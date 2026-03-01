import { Buffer } from 'buffer';
import * as git from 'isomorphic-git';
import http from 'isomorphic-git/http/web';

import { expoFsAdapter } from '@/lib/fs-adapter';
import { ensureCloneFolder, ensureRepoRootDir, repoDir } from '@/lib/repo-storage';

function authForToken(token: string) {
  return () => ({
    username: 'git',
    password: token,
  });
}

function looksLikeMarkdown(path: string) {
  const lower = path.toLowerCase();
  return lower.endsWith('.md') || lower.endsWith('.markdown') || lower.endsWith('.mdx');
}

export type CommitFileDiff = {
  path: string;
  status: 'added' | 'deleted' | 'modified';
  additions: number;
  deletions: number;
  addedPreview: string[];
  removedPreview: string[];
  beforeContent: string;
  afterContent: string;
};

export type PushOutcome = {
  status: 'already_synced' | 'pushed' | 'remote_ahead' | 'diverged';
};

export type RepoSyncState = 'in_sync' | 'local_ahead' | 'remote_ahead' | 'diverged';

export type RepoDebugState = {
  repoName: string;
  branch: string;
  remoteBranch: string;
  headOid: string | null;
  remoteOid: string | null;
  mergeHeadRef: string | null;
  mergeHeadAltRef: string | null;
  mergeHeadFile: string | null;
  mergeInProgress: boolean;
  unresolvedConflictCount: number;
  syncState: RepoSyncState;
};

export type RepoDirEntry = {
  name: string;
  path: string;
  kind: 'folder' | 'file';
};

export type WorkingTreeChange = {
  path: string;
  status: 'added' | 'modified' | 'deleted';
  addedPreview: string[];
  removedPreview: string[];
};

export type WorkingFileChange = {
  status: 'added' | 'modified' | 'deleted';
  addedPreview: string[];
  removedPreview: string[];
};

export type MergeConflictStrategy = 'local' | 'remote';

function resolveRepoDir(repoKey: string) {
  const [first, ...rest] = repoKey.split('/');
  if (rest.length === 0) {
    return repoDir(first, 'default');
  }
  return repoDir(rest.join('/'), first);
}

export function getLocalRepoDir(repoKey: string) {
  return resolveRepoDir(repoKey);
}

async function resolveCurrentBranch(repoName: string) {
  const dir = resolveRepoDir(repoName);
  const current = await git.currentBranch({
    fs: expoFsAdapter as never,
    dir,
    fullname: false,
  });

  const localBranches = await git.listBranches({
    fs: expoFsAdapter as never,
    dir,
  });
  const remoteBranches = await git
    .listBranches({
      fs: expoFsAdapter as never,
      dir,
      remote: 'origin',
    })
    .catch(() => [] as string[]);

  // `currentBranch()` can return stale "master" in cloned repos.
  // Only trust it when it exists as a local branch or remote branch.
  if (current && (localBranches.includes(current) || remoteBranches.includes(current))) {
    return current;
  }

  if (localBranches.includes('main') || remoteBranches.includes('main')) return 'main';
  if (localBranches.includes('master') || remoteBranches.includes('master')) return 'master';
  return localBranches[0] ?? remoteBranches[0] ?? 'main';
}

async function resolvePullRefs(repoName: string) {
  const dir = resolveRepoDir(repoName);
  const ref = await resolveCurrentBranch(repoName);
  const localBranches = await git.listBranches({
    fs: expoFsAdapter as never,
    dir,
  });
  const remoteBranches = await git
    .listBranches({
      fs: expoFsAdapter as never,
      dir,
      remote: 'origin',
    })
    .catch(() => [] as string[]);

  let finalRef = ref;
  let remoteRef = remoteBranches.includes(ref) ? ref : (remoteBranches[0] ?? ref);

  // Ensure the local branch exists before pull/log (self-heal for clones with stale HEAD refs).
  if (!localBranches.includes(finalRef)) {
    if (remoteBranches.includes(remoteRef)) {
      try {
        await git.checkout({
          fs: expoFsAdapter as never,
          dir,
          ref: remoteRef,
          remote: 'origin',
          track: true,
        });
        finalRef = remoteRef;
      } catch {
        await git.branch({
          fs: expoFsAdapter as never,
          dir,
          ref: remoteRef,
          object: `refs/remotes/origin/${remoteRef}`,
          checkout: true,
          force: true,
        });
        finalRef = remoteRef;
      }
    } else if (localBranches[0]) {
      finalRef = localBranches[0];
      remoteRef = finalRef;
    }
  }

  if (!remoteBranches.includes(remoteRef)) {
    remoteRef = remoteBranches[0] ?? finalRef;
  }

  if (!finalRef) {
    finalRef = 'main';
  }

  return { ref: finalRef, remoteRef };
}

export async function cloneRepo(params: {
  repoName: string;
  url: string;
  token: string;
  folderName?: string;
  defaultBranch?: string;
  singleBranch?: boolean;
}) {
  await ensureRepoRootDir();
  const folderName = (params.folderName ?? 'default').trim() || 'default';
  await ensureCloneFolder(folderName);
  const dir = repoDir(params.repoName, folderName);

  await git.clone({
    fs: expoFsAdapter as never,
    http,
    dir,
    url: params.url,
    ref: params.defaultBranch,
    singleBranch: params.singleBranch ?? true,
    depth: 25,
    onAuth: authForToken(params.token),
  });
}

/** Thrown when pull with merge hits conflicts; includes fetchHead for creating merge commit later */
export class MergeConflictWithHeadError extends Error {
  code = 'MergeConflictError';
  data: { filepaths: string[] };
  fetchHead: string;
  constructor(message: string, filepaths: string[], fetchHead: string) {
    super(message);
    this.name = 'MergeConflictWithHeadError';
    this.data = { filepaths };
    this.fetchHead = fetchHead;
  }
}

export async function pullRepo(
  repoName: string,
  token: string,
  options?: { fastForwardOnly?: boolean },
) {
  const dir = resolveRepoDir(repoName);
  const { ref, remoteRef } = await resolvePullRefs(repoName);

  if (options?.fastForwardOnly === false) {
    // Use fetch + merge(abortOnConflict: false) so the repo is left in merge state
    // (index + worktree with conflicts); then we can resolve and commit merge.
    const auth = authForToken(token);
    const { fetchHead, fetchHeadDescription } = await git.fetch({
      fs: expoFsAdapter as never,
      http,
      dir,
      ref: remoteRef,
      remote: 'origin',
      singleBranch: true,
      onAuth: auth,
    });
    if (!fetchHead) {
      return;
    }
    const author = { name: 'Git Mobile', email: 'mobile@local.dev' };
    try {
      await git.merge({
        fs: expoFsAdapter as never,
        dir,
        ours: ref,
        theirs: fetchHead,
        fastForwardOnly: false,
        abortOnConflict: false,
        message: `Merge ${fetchHeadDescription ?? remoteRef}`,
        author,
      });
    } catch (e: unknown) {
      const err = e as Error & { data?: { filepaths?: string[] } };
      if (err?.name === 'MergeConflictError' && err?.data?.filepaths) {
        throw new MergeConflictWithHeadError(
          err.message,
          err.data.filepaths,
          fetchHead,
        );
      }
      throw e;
    }
    await git.checkout({
      fs: expoFsAdapter as never,
      dir,
      ref,
    });
    return;
  }

  return git.pull({
    fs: expoFsAdapter as never,
    http,
    dir,
    ref,
    remoteRef,
    author: {
      name: 'Git Mobile',
      email: 'mobile@local.dev',
    },
    singleBranch: true,
    fastForwardOnly: options?.fastForwardOnly ?? true,
    onAuth: authForToken(token),
  });
}

export async function pushRepo(repoName: string, token: string) {
  const dir = resolveRepoDir(repoName);
  const { ref, remoteRef } = await resolvePullRefs(repoName);

  await git.fetch({
    fs: expoFsAdapter as never,
    http,
    dir,
    ref: remoteRef,
    singleBranch: true,
    onAuth: authForToken(token),
  });

  const localOid = await git
    .resolveRef({
      fs: expoFsAdapter as never,
      dir,
      ref,
    })
    .catch(() => null as string | null);
  const trackingOid = await git
    .resolveRef({
      fs: expoFsAdapter as never,
      dir,
      ref: `refs/remotes/origin/${remoteRef}`,
    })
    .catch(() => null as string | null);

  if (localOid && trackingOid && localOid === trackingOid) {
    return { status: 'already_synced' } as PushOutcome;
  }

  if (localOid && trackingOid) {
    const localAhead = await git
      .isDescendent({
        fs: expoFsAdapter as never,
        dir,
        oid: localOid,
        ancestor: trackingOid,
        depth: -1,
      })
      .catch(() => false);

    const remoteAhead = await git
      .isDescendent({
        fs: expoFsAdapter as never,
        dir,
        oid: trackingOid,
        ancestor: localOid,
        depth: -1,
      })
      .catch(() => false);

    if (remoteAhead && !localAhead) {
      return { status: 'remote_ahead' } as PushOutcome;
    }
    if (!remoteAhead && !localAhead) {
      return { status: 'diverged' } as PushOutcome;
    }
  }

  await git.push({
    fs: expoFsAdapter as never,
    http,
    dir,
    ref,
    remoteRef,
    onAuth: authForToken(token),
  });

  return { status: 'pushed' } as PushOutcome;
}

export async function getRepoSyncState(repoName: string, token: string): Promise<RepoSyncState> {
  const dir = resolveRepoDir(repoName);
  const { ref, remoteRef } = await resolvePullRefs(repoName);

  await git.fetch({
    fs: expoFsAdapter as never,
    http,
    dir,
    ref: remoteRef,
    singleBranch: true,
    onAuth: authForToken(token),
  });

  const localOid = await git
    .resolveRef({
      fs: expoFsAdapter as never,
      dir,
      ref,
    })
    .catch(() => null as string | null);
  const trackingOid = await git
    .resolveRef({
      fs: expoFsAdapter as never,
      dir,
      ref: `refs/remotes/origin/${remoteRef}`,
    })
    .catch(() => null as string | null);

  if (!localOid || !trackingOid || localOid === trackingOid) {
    return 'in_sync';
  }

  const localAhead = await git
    .isDescendent({
      fs: expoFsAdapter as never,
      dir,
      oid: localOid,
      ancestor: trackingOid,
      depth: -1,
    })
    .catch(() => false);

  const remoteAhead = await git
    .isDescendent({
      fs: expoFsAdapter as never,
      dir,
      oid: trackingOid,
      ancestor: localOid,
      depth: -1,
    })
    .catch(() => false);

  if (localAhead && !remoteAhead) return 'local_ahead';
  if (remoteAhead && !localAhead) return 'remote_ahead';
  return 'diverged';
}

export async function getRepoDebugState(repoName: string, token: string): Promise<RepoDebugState> {
  const dir = resolveRepoDir(repoName);
  const { ref, remoteRef } = await resolvePullRefs(repoName);

  await git
    .fetch({
      fs: expoFsAdapter as never,
      http,
      dir,
      ref: remoteRef,
      singleBranch: true,
      onAuth: authForToken(token),
    })
    .catch(() => {});

  const [headOid, remoteOid, mergeHeadRef, mergeHeadAltRef, mergeHeadFileRaw, conflictFiles, syncState] =
    await Promise.all([
      git
        .resolveRef({
          fs: expoFsAdapter as never,
          dir,
          ref,
        })
        .catch(() => null as string | null),
      git
        .resolveRef({
          fs: expoFsAdapter as never,
          dir,
          ref: `refs/remotes/origin/${remoteRef}`,
        })
        .catch(() => null as string | null),
      git
        .resolveRef({
          fs: expoFsAdapter as never,
          dir,
          ref: 'MERGE_HEAD',
        })
        .catch(() => null as string | null),
      git
        .resolveRef({
          fs: expoFsAdapter as never,
          dir,
          ref: 'refs/MERGE_HEAD',
        })
        .catch(() => null as string | null),
      expoFsAdapter.promises
        .readFile(`${dir}/.git/MERGE_HEAD`, { encoding: 'utf8' })
        .then((value) => String(value).trim())
        .catch(() => ''),
      getMergeConflictFiles(repoName).catch(() => [] as string[]),
      getRepoSyncState(repoName, token).catch(() => 'diverged' as RepoSyncState),
    ]);

  const mergeHeadFile = mergeHeadFileRaw || null;
  const mergeInProgress = !!(mergeHeadRef || mergeHeadAltRef || mergeHeadFile);

  return {
    repoName,
    branch: ref,
    remoteBranch: remoteRef,
    headOid,
    remoteOid,
    mergeHeadRef,
    mergeHeadAltRef,
    mergeHeadFile,
    mergeInProgress,
    unresolvedConflictCount: conflictFiles.length,
    syncState,
  };
}

export async function getCommitLog(repoName: string, limit?: number) {
  const dir = resolveRepoDir(repoName);
  const currentRef = await git
    .currentBranch({
      fs: expoFsAdapter as never,
      dir,
      fullname: false,
    })
    .catch(() => null as string | null);

  const baseOptions = {
    fs: expoFsAdapter as never,
    dir,
    ...(typeof limit === 'number' ? { depth: limit } : {}),
  };

  if (currentRef) {
    return git.log({
      ...baseOptions,
      ref: currentRef,
    });
  }

  return git.log({
    ...baseOptions,
  });
}

export async function getHeadCommitOid(repoName: string) {
  const { ref } = await resolvePullRefs(repoName);
  return git
    .resolveRef({
      fs: expoFsAdapter as never,
      dir: resolveRepoDir(repoName),
      ref,
    })
    .catch(() => null as string | null);
}

function lineCount(text: string) {
  if (!text) return 0;
  return text.split('\n').length;
}

const MAX_PREVIEW_LINES = 12;

function getLinePreview(before: string, after: string) {
  const beforeLines = before ? before.split('\n') : [];
  const afterLines = after ? after.split('\n') : [];
  const maxLength = Math.max(beforeLines.length, afterLines.length);
  const addedPreview: string[] = [];
  const removedPreview: string[] = [];

  for (let i = 0; i < maxLength; i += 1) {
    const prev = beforeLines[i];
    const next = afterLines[i];
    if (prev === next) {
      continue;
    }
    if (typeof prev === 'string' && removedPreview.length < MAX_PREVIEW_LINES) {
      removedPreview.push(prev);
    }
    if (typeof next === 'string' && addedPreview.length < MAX_PREVIEW_LINES) {
      addedPreview.push(next);
    }
    if (addedPreview.length >= MAX_PREVIEW_LINES && removedPreview.length >= MAX_PREVIEW_LINES) {
      break;
    }
  }

  return { addedPreview, removedPreview };
}

async function readBlobTextIfPossible(dir: string, commitOid: string, filepath: string) {
  try {
    const { blob } = await git.readBlob({
      fs: expoFsAdapter as never,
      dir,
      oid: commitOid,
      filepath,
    });
    return Buffer.from(blob).toString('utf8');
  } catch {
    return '';
  }
}

async function readWorkdirTextIfPossible(dir: string, filepath: string) {
  try {
    const fullPath = `${dir}/${filepath}`;
    const content = await expoFsAdapter.promises.readFile(fullPath, { encoding: 'utf8' });
    const text = typeof content === 'string' ? content : Buffer.from(content).toString('utf8');
    return text.includes('\u0000') ? '' : text;
  } catch {
    return '';
  }
}

export async function getCommitDiff(repoName: string, commitOid: string) {
  const dir = resolveRepoDir(repoName);
  const commit = await git.readCommit({
    fs: expoFsAdapter as never,
    dir,
    oid: commitOid,
  });

  const parentFromCommit = commit.commit.parent[0];
  let parentOid: string | undefined;
  if (parentFromCommit) {
    const parentExists = await git
      .readCommit({
        fs: expoFsAdapter as never,
        dir,
        oid: parentFromCommit,
      })
      .then(() => true)
      .catch(() => false);
    parentOid = parentExists ? parentFromCommit : undefined;
  }
  const currentFiles = await git.listFiles({
    fs: expoFsAdapter as never,
    dir,
    ref: commitOid,
  });
  const parentFiles = parentOid
    ? await git.listFiles({
        fs: expoFsAdapter as never,
        dir,
        ref: parentOid,
      }).catch(() => [] as string[])
    : [];

  const currentSet = new Set(currentFiles);
  const parentSet = new Set(parentFiles);
  const allPaths = Array.from(new Set([...currentFiles, ...parentFiles])).sort((a, b) =>
    a.localeCompare(b),
  );

  const changes: CommitFileDiff[] = [];
  for (const path of allPaths) {
    const inCurrent = currentSet.has(path);
    const inParent = parentSet.has(path);

    if (inCurrent && !inParent) {
      const text = await readBlobTextIfPossible(dir, commitOid, path);
      const addedPreview = text ? text.split('\n').slice(0, MAX_PREVIEW_LINES) : [];
      changes.push({
        path,
        status: 'added',
        additions: lineCount(text),
        deletions: 0,
        addedPreview,
        removedPreview: [],
        beforeContent: '',
        afterContent: text,
      });
      continue;
    }

    if (!inCurrent && inParent && parentOid) {
      const text = await readBlobTextIfPossible(dir, parentOid, path);
      const removedPreview = text ? text.split('\n').slice(0, MAX_PREVIEW_LINES) : [];
      changes.push({
        path,
        status: 'deleted',
        additions: 0,
        deletions: lineCount(text),
        addedPreview: [],
        removedPreview,
        beforeContent: text,
        afterContent: '',
      });
      continue;
    }

    if (inCurrent && inParent && parentOid) {
      const [before, after] = await Promise.all([
        readBlobTextIfPossible(dir, parentOid, path),
        readBlobTextIfPossible(dir, commitOid, path),
      ]);
      if (before !== after) {
        const { addedPreview, removedPreview } = getLinePreview(before, after);
        changes.push({
          path,
          status: 'modified',
          additions: addedPreview.length,
          deletions: removedPreview.length,
          addedPreview,
          removedPreview,
          beforeContent: before,
          afterContent: after,
        });
      }
    }
  }

  return changes;
}

export async function getStatusMatrix(repoName: string) {
  return git.statusMatrix({
    fs: expoFsAdapter as never,
    dir: resolveRepoDir(repoName),
  });
}

export async function getMergeConflictFiles(repoName: string) {
  const matrix = await git.statusMatrix({
    fs: expoFsAdapter as never,
    dir: resolveRepoDir(repoName),
  });

  return matrix
    .filter(([, , , stage]) => stage === 0)
    .map(([filepath]) => filepath);
}

export async function isMergeInProgress(repoName: string) {
  const dir = resolveRepoDir(repoName);
  const mergeHead = await git
    .resolveRef({
      fs: expoFsAdapter as never,
      dir,
      ref: 'MERGE_HEAD',
    })
    .catch(() => null as string | null);

  if (mergeHead) {
    return true;
  }

  const mergeHeadAlt = await git
    .resolveRef({
      fs: expoFsAdapter as never,
      dir,
      ref: 'refs/MERGE_HEAD',
    })
    .catch(() => null as string | null);

  if (mergeHeadAlt) {
    return true;
  }

  const mergeHeadFile = await expoFsAdapter.promises
    .readFile(`${dir}/.git/MERGE_HEAD`, { encoding: 'utf8' })
    .then((value) => String(value).trim())
    .catch(() => '');

  return mergeHeadFile.length > 0;
}

export async function resolveMergeConflictFile(
  repoName: string,
  filepath: string,
  strategy: MergeConflictStrategy,
) {
  const dir = resolveRepoDir(repoName);
  const requestedPath = filepath.trim().replace(/^\.\/+/, '').replace(/\.+$/, '');
  const { remoteRef } = await resolvePullRefs(repoName);
  const refCandidates =
    strategy === 'local'
      ? ['HEAD']
      : ['MERGE_HEAD', 'refs/MERGE_HEAD', `refs/remotes/origin/${remoteRef}`];
  let selectedOid: string | null = null;
  for (const ref of refCandidates) {
    selectedOid = await git
      .resolveRef({
        fs: expoFsAdapter as never,
        dir,
        ref,
      })
      .catch(() => null as string | null);
    if (selectedOid) break;
  }
  if (!selectedOid) {
    throw new Error(
      `Could not resolve ${strategy === 'local' ? 'HEAD' : 'remote merge source'} (MERGE_HEAD/origin/${remoteRef}).`,
    );
  }

  const candidateFiles = await git
    .listFiles({
      fs: expoFsAdapter as never,
      dir,
      ref: selectedOid,
    })
    .catch(() => [] as string[]);

  let resolvedPath = requestedPath;
  if (!candidateFiles.includes(resolvedPath)) {
    const extensionMatch = candidateFiles.find((candidate) => candidate === `${requestedPath}.md`);
    const prefixMatch = candidateFiles.find((candidate) => candidate.startsWith(`${requestedPath}.`));
    resolvedPath = extensionMatch ?? prefixMatch ?? requestedPath;
  }

  const blobResult = await git
    .readBlob({
      fs: expoFsAdapter as never,
      dir,
      oid: selectedOid,
      filepath: resolvedPath,
    })
    .catch(() => null as { blob: Uint8Array } | null);

  const fullPath = `${dir}/${resolvedPath}`;

  if (blobResult?.blob) {
    await expoFsAdapter.promises.writeFile(fullPath, Buffer.from(blobResult.blob));
    await git.add({
      fs: expoFsAdapter as never,
      dir,
      filepath: resolvedPath,
    });
    return;
  }

  // File does not exist in selected side (e.g. delete). Remove locally and stage removal.
  await expoFsAdapter.promises.unlink(fullPath).catch(() => {});
  await git.remove({
    fs: expoFsAdapter as never,
    dir,
    filepath: resolvedPath,
  });
}

export async function getWorkingTreeChanges(repoName: string): Promise<WorkingTreeChange[]> {
  const dir = resolveRepoDir(repoName);
  const headOid = await git
    .resolveRef({
      fs: expoFsAdapter as never,
      dir,
      ref: 'HEAD',
    })
    .catch(() => null as string | null);
  const matrix = await git.statusMatrix({
    fs: expoFsAdapter as never,
    dir,
  });

  const changed = matrix.filter(([, head, workdir]) => head !== workdir);
  const result: WorkingTreeChange[] = [];

  for (const [filepath, head, workdir] of changed) {
    const before = head !== 0 && headOid ? await readBlobTextIfPossible(dir, headOid, filepath) : '';
    const after = workdir !== 0 ? await readWorkdirTextIfPossible(dir, filepath) : '';
    const { addedPreview, removedPreview } = getLinePreview(before, after);

    if (head === 0 && workdir !== 0) {
      result.push({ path: filepath, status: 'added', addedPreview, removedPreview });
      continue;
    }
    if (head !== 0 && workdir === 0) {
      result.push({ path: filepath, status: 'deleted', addedPreview, removedPreview });
      continue;
    }
    result.push({ path: filepath, status: 'modified', addedPreview, removedPreview });
  }

  return result;
}

export async function getWorkingFileChange(
  repoName: string,
  relativePath: string,
): Promise<WorkingFileChange | null> {
  const dir = resolveRepoDir(repoName);
  const matrix = await git.statusMatrix({
    fs: expoFsAdapter as never,
    dir,
    filepaths: [relativePath],
  });
  const row = matrix[0];
  if (!row) return null;

  const [, head, workdir] = row;
  if (head === workdir) return null;

  const headOid = await git
    .resolveRef({
      fs: expoFsAdapter as never,
      dir,
      ref: 'HEAD',
    })
    .catch(() => null as string | null);

  const before = head !== 0 && headOid ? await readBlobTextIfPossible(dir, headOid, relativePath) : '';
  const after = workdir !== 0 ? await readWorkdirTextIfPossible(dir, relativePath) : '';
  const { addedPreview, removedPreview } = getLinePreview(before, after);

  if (head === 0 && workdir !== 0) {
    return { status: 'added', addedPreview, removedPreview };
  }
  if (head !== 0 && workdir === 0) {
    return { status: 'deleted', addedPreview, removedPreview };
  }
  return { status: 'modified', addedPreview, removedPreview };
}

export async function discardLocalChanges(repoName: string) {
  const dir = resolveRepoDir(repoName);
  const matrix = await git.statusMatrix({
    fs: expoFsAdapter as never,
    dir,
  });

  const trackedToRestore: string[] = [];
  const untrackedToDelete: string[] = [];

  for (const [filepath, head, workdir] of matrix) {
    if (head === workdir) continue;
    if (head === 0 && workdir !== 0) {
      untrackedToDelete.push(filepath);
      continue;
    }
    trackedToRestore.push(filepath);
  }

  for (const filepath of untrackedToDelete) {
    const fullPath = `${dir}/${filepath}`;
    await expoFsAdapter.promises.unlink(fullPath).catch(() => {});
  }

  if (trackedToRestore.length > 0) {
    await git.checkout({
      fs: expoFsAdapter as never,
      dir,
      force: true,
      filepaths: trackedToRestore,
    });
  }
}

export async function commitAll(
  repoName: string,
  message: string,
  options?: { mergeParentOid?: string },
) {
  const dir = resolveRepoDir(repoName);
  const matrix = await git.statusMatrix({
    fs: expoFsAdapter as never,
    dir,
  });

  for (const [filepath, head, workdir, stage] of matrix) {
    if (head !== workdir || workdir !== stage) {
      await git.add({
        fs: expoFsAdapter as never,
        dir,
        filepath,
      });
    }
  }

  const headOid = await git
    .resolveRef({
      fs: expoFsAdapter as never,
      dir,
      ref: 'HEAD',
    })
    .catch(() => null as string | null);
  const parent: string[] =
    options?.mergeParentOid && headOid
      ? [headOid, options.mergeParentOid]
      : [];

  const { ref } = await resolvePullRefs(repoName);
  const branchRef = ref.startsWith('refs/') ? ref : `refs/heads/${ref}`;

  return git.commit({
    fs: expoFsAdapter as never,
    dir,
    message,
    author: {
      name: 'Git Mobile',
      email: 'mobile@local.dev',
    },
    ref: branchRef,
    ...(parent.length > 0 ? { parent } : {}),
  });
}

export async function readTextFile(repoName: string, relativePath: string) {
  const fullPath = `${resolveRepoDir(repoName)}/${relativePath}`;
  const content = await expoFsAdapter.promises.readFile(fullPath, {
    encoding: 'utf8',
  });
  return typeof content === 'string' ? content : Buffer.from(content).toString('utf8');
}

export async function writeTextFile(repoName: string, relativePath: string, content: string) {
  const fullPath = `${resolveRepoDir(repoName)}/${relativePath}`;
  await expoFsAdapter.promises.writeFile(fullPath, content, { encoding: 'utf8' });
}

export async function listRepoDirectoryEntries(
  repoName: string,
  relativeDir = '',
  markdownOnly = false,
) {
  const root = resolveRepoDir(repoName);
  const normalizedDir = relativeDir.replace(/^\/+|\/+$/g, '');
  const targetDir = normalizedDir ? `${root}/${normalizedDir}` : root;
  const names = await expoFsAdapter.promises.readdir(targetDir);
  const candidateNames = names.filter((name) => name !== '.git');
  const entriesNested = await Promise.all(
    candidateNames.map(async (name) => {
      const fullPath = `${targetDir}/${name}`;
      const stats = await expoFsAdapter.promises.stat(fullPath);
      if (stats.isDirectory()) {
        return [
          {
            name,
            path: normalizedDir ? `${normalizedDir}/${name}` : name,
            kind: 'folder' as const,
          },
        ];
      }

      if (!markdownOnly || looksLikeMarkdown(name)) {
        return [
          {
            name,
            path: normalizedDir ? `${normalizedDir}/${name}` : name,
            kind: 'file' as const,
          },
        ];
      }

      return [] as RepoDirEntry[];
    }),
  );
  const entries = entriesNested.flat();

  return entries.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

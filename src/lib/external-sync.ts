import * as FileSystem from 'expo-file-system/legacy';

import { getLocalRepoDir } from '@/lib/git';

type RepoExternalUriMap = Record<string, string>;

const REPO_EXTERNAL_URI_DB = `${FileSystem.documentDirectory}repo-external-uri-map.json`;

function possibleRepoKeys(repoKey: string) {
  if (repoKey.startsWith('default/')) {
    const bare = repoKey.slice('default/'.length);
    return [repoKey, bare];
  }
  return [repoKey, `default/${repoKey}`];
}

async function readRepoExternalUriDb(): Promise<RepoExternalUriMap> {
  try {
    const info = await FileSystem.getInfoAsync(REPO_EXTERNAL_URI_DB);
    if (!info.exists) return {};
    const raw = await FileSystem.readAsStringAsync(REPO_EXTERNAL_URI_DB, {
      encoding: FileSystem.EncodingType.UTF8,
    });
    if (!raw.trim()) return {};
    return JSON.parse(raw) as RepoExternalUriMap;
  } catch {
    return {};
  }
}

async function writeRepoExternalUriDb(db: RepoExternalUriMap) {
  await FileSystem.writeAsStringAsync(REPO_EXTERNAL_URI_DB, JSON.stringify(db), {
    encoding: FileSystem.EncodingType.UTF8,
  });
}

function mimeTypeForFileName(fileName: string) {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'text/markdown';
  if (lower.endsWith('.txt')) return 'text/plain';
  if (lower.endsWith('.json')) return 'application/json';
  if (lower.endsWith('.js')) return 'application/javascript';
  if (lower.endsWith('.ts')) return 'application/typescript';
  if (lower.endsWith('.yml') || lower.endsWith('.yaml')) return 'application/x-yaml';
  if (lower.endsWith('.xml')) return 'application/xml';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.gif')) return 'image/gif';
  return 'application/octet-stream';
}

function sanitizePathSegment(name: string) {
  const cleaned = name.trim();
  if (!cleaned || cleaned === '.' || cleaned === '..' || cleaned.includes('/')) return null;
  return cleaned;
}

function nameFromSafUri(uri: string) {
  try {
    const decoded = decodeURIComponent(uri);
    let segment = decoded.slice(decoded.lastIndexOf('/') + 1);
    const colonIndex = segment.lastIndexOf(':');
    if (colonIndex >= 0) {
      segment = segment.slice(colonIndex + 1);
    }
    const slashIndex = segment.lastIndexOf('/');
    if (slashIndex >= 0) {
      segment = segment.slice(slashIndex + 1);
    }
    return sanitizePathSegment(segment);
  } catch {
    return null;
  }
}

async function isSafDirectory(uri: string) {
  try {
    await FileSystem.StorageAccessFramework.readDirectoryAsync(uri);
    return true;
  } catch {
    return false;
  }
}

async function clearSafDirectory(dirUri: string) {
  const childUris = await FileSystem.StorageAccessFramework.readDirectoryAsync(dirUri);
  for (const childUri of childUris) {
    if (await isSafDirectory(childUri)) {
      await clearSafDirectory(childUri);
    }
    await FileSystem.StorageAccessFramework.deleteAsync(childUri, { idempotent: true });
  }
}

async function exportLocalDirToSafRecursive(localDir: string, safDirUri: string) {
  let fileCount = 0;
  let dirCount = 0;
  const entries = await FileSystem.readDirectoryAsync(localDir);

  for (const entry of entries) {
    if (entry === '.git') continue;

    const localPath = `${localDir}/${entry}`;
    const info = await FileSystem.getInfoAsync(localPath);

    if (info.isDirectory) {
      const childDirUri = await FileSystem.StorageAccessFramework.makeDirectoryAsync(safDirUri, entry);
      dirCount += 1;
      const childResult = await exportLocalDirToSafRecursive(localPath, childDirUri);
      fileCount += childResult.fileCount;
      dirCount += childResult.dirCount;
      continue;
    }

    const fileUri = await FileSystem.StorageAccessFramework.createFileAsync(
      safDirUri,
      entry,
      mimeTypeForFileName(entry),
    );
    const base64Content = await FileSystem.readAsStringAsync(localPath, {
      encoding: FileSystem.EncodingType.Base64,
    });
    await FileSystem.StorageAccessFramework.writeAsStringAsync(fileUri, base64Content, {
      encoding: FileSystem.EncodingType.Base64,
    });
    fileCount += 1;
  }

  return { fileCount, dirCount };
}

async function importSafDirToLocalRecursive(safDirUri: string, localDir: string) {
  let updatedFileCount = 0;
  let createdDirCount = 0;
  const childUris = await FileSystem.StorageAccessFramework.readDirectoryAsync(safDirUri);

  for (const childUri of childUris) {
    const childName = nameFromSafUri(childUri);
    if (!childName || childName === '.git') continue;

    const nextLocalPath = `${localDir}/${childName}`;
    if (await isSafDirectory(childUri)) {
      const info = await FileSystem.getInfoAsync(nextLocalPath);
      if (!info.exists) {
        await FileSystem.makeDirectoryAsync(nextLocalPath, { intermediates: true });
        createdDirCount += 1;
      }
      const childResult = await importSafDirToLocalRecursive(childUri, nextLocalPath);
      updatedFileCount += childResult.updatedFileCount;
      createdDirCount += childResult.createdDirCount;
      continue;
    }

    const incomingBase64 = await FileSystem.readAsStringAsync(childUri, {
      encoding: FileSystem.EncodingType.Base64,
    });
    const existingInfo = await FileSystem.getInfoAsync(nextLocalPath);
    let changed = true;
    if (existingInfo.exists && !existingInfo.isDirectory) {
      const existingBase64 = await FileSystem.readAsStringAsync(nextLocalPath, {
        encoding: FileSystem.EncodingType.Base64,
      });
      changed = existingBase64 !== incomingBase64;
    } else {
      const parentDir = nextLocalPath.slice(0, nextLocalPath.lastIndexOf('/'));
      await FileSystem.makeDirectoryAsync(parentDir, { intermediates: true });
    }

    if (changed) {
      await FileSystem.writeAsStringAsync(nextLocalPath, incomingBase64, {
        encoding: FileSystem.EncodingType.Base64,
      });
      updatedFileCount += 1;
    }
  }

  return { updatedFileCount, createdDirCount };
}

export async function setExternalRepoUri(repoKey: string, externalRepoDirUri: string) {
  const db = await readRepoExternalUriDb();
  for (const key of possibleRepoKeys(repoKey)) {
    db[key] = externalRepoDirUri;
  }
  await writeRepoExternalUriDb(db);
}

export async function removeExternalRepoUri(repoKey: string) {
  const db = await readRepoExternalUriDb();
  for (const key of possibleRepoKeys(repoKey)) {
    delete db[key];
  }
  await writeRepoExternalUriDb(db);
}

export async function getExternalRepoUri(repoKey: string) {
  const db = await readRepoExternalUriDb();
  for (const key of possibleRepoKeys(repoKey)) {
    if (db[key]) return db[key];
  }
  return null;
}

export async function syncInternalToExternalRepo(repoKey: string) {
  const externalRepoDirUri = await getExternalRepoUri(repoKey);
  if (!externalRepoDirUri) {
    return { synced: false, reason: 'no_external_mapping' as const, fileCount: 0, dirCount: 0 };
  }

  const localRepoDir = getLocalRepoDir(repoKey);
  const localRepoInfo = await FileSystem.getInfoAsync(localRepoDir);
  if (!localRepoInfo.exists || !localRepoInfo.isDirectory) {
    return { synced: false, reason: 'missing_local_repo' as const, fileCount: 0, dirCount: 0 };
  }

  await clearSafDirectory(externalRepoDirUri);
  const result = await exportLocalDirToSafRecursive(localRepoDir, externalRepoDirUri);
  return { synced: true, reason: null, fileCount: result.fileCount, dirCount: result.dirCount };
}

export async function syncExternalToInternalRepo(repoKey: string) {
  const externalRepoDirUri = await getExternalRepoUri(repoKey);
  if (!externalRepoDirUri) {
    return {
      synced: false,
      reason: 'no_external_mapping' as const,
      updatedFileCount: 0,
      createdDirCount: 0,
    };
  }

  const localRepoDir = getLocalRepoDir(repoKey);
  const localRepoInfo = await FileSystem.getInfoAsync(localRepoDir);
  if (!localRepoInfo.exists) {
    await FileSystem.makeDirectoryAsync(localRepoDir, { intermediates: true });
  }

  const result = await importSafDirToLocalRecursive(externalRepoDirUri, localRepoDir);
  return {
    synced: true,
    reason: null,
    updatedFileCount: result.updatedFileCount,
    createdDirCount: result.createdDirCount,
  };
}

export async function exportLocalDirToSaf(localDir: string, safDirUri: string) {
  return exportLocalDirToSafRecursive(localDir, safDirUri);
}

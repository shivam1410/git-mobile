import Ionicons from '@expo/vector-icons/Ionicons';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as FileSystem from 'expo-file-system/legacy';
import {
  Alert,
  FlatList,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  ToastAndroid,
  View,
} from 'react-native';

import { useAuth } from '@/context/auth-context';
import { syncExternalToInternalRepo, syncInternalToExternalRepo } from '@/lib/external-sync';
import {
  commitAll,
  discardLocalChanges,
  getMergeConflictFiles,
  getRepoDebugState,
  getRepoSyncState,
  getHeadCommitOid,
  getStatusMatrix,
  getWorkingTreeChanges,
  isMergeInProgress,
  listRepoDirectoryEntries,
  MergeConflictWithHeadError,
  pullRepo,
  pushRepo,
  resolveMergeConflictFile,
  type RepoDirEntry,
  type MergeConflictStrategy,
  type WorkingTreeChange,
} from '@/lib/git';

type StatusSnapshot = {
  time: string;
  changedFiles: string[];
};

type StatusSnapshotByRepo = Record<string, StatusSnapshot>;

const STATUS_DB_FILE = `${FileSystem.documentDirectory}status-snapshots.json`;

async function readStatusDb(): Promise<StatusSnapshotByRepo> {
  try {
    const info = await FileSystem.getInfoAsync(STATUS_DB_FILE);
    if (!info.exists) return {};
    const raw = await FileSystem.readAsStringAsync(STATUS_DB_FILE, {
      encoding: FileSystem.EncodingType.UTF8,
    });
    if (!raw.trim()) return {};
    return JSON.parse(raw) as StatusSnapshotByRepo;
  } catch {
    return {};
  }
}

async function writeStatusDb(db: StatusSnapshotByRepo) {
  await FileSystem.writeAsStringAsync(STATUS_DB_FILE, JSON.stringify(db), {
    encoding: FileSystem.EncodingType.UTF8,
  });
}

export default function RepoFilesScreen() {
  const { token } = useAuth();
  const { name } = useLocalSearchParams<{ name: string }>();
  const repoName = decodeURIComponent(name ?? '');
  const displayRepoName = repoName.startsWith('default/') ? repoName.slice('default/'.length) : repoName;

  const [entries, setEntries] = useState<RepoDirEntry[]>([]);
  const [scanningChanges, setScanningChanges] = useState(false);
  const [statusSnapshot, setStatusSnapshot] = useState<StatusSnapshot | null>(null);
  const [statusExpanded, setStatusExpanded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [syncAction, setSyncAction] = useState<'pull' | 'push' | null>(null);
  const [pullConflictVisible, setPullConflictVisible] = useState(false);
  const [pullConflictFiles, setPullConflictFiles] = useState<string[]>([]);
  const [pullConflictChanges, setPullConflictChanges] = useState<WorkingTreeChange[]>([]);
  const [mergeConflictVisible, setMergeConflictVisible] = useState(false);
  const [mergeConflictFiles, setMergeConflictFiles] = useState<string[]>([]);
  const [mergeSourceOid, setMergeSourceOid] = useState<string | null>(null);
  const [resolvingConflictFile, setResolvingConflictFile] = useState<string | null>(null);
  const [commitMessage, setCommitMessage] = useState('Update from Git Mobile');
  const [currentPath, setCurrentPath] = useState('');
  const entriesCacheRef = useRef<Record<string, RepoDirEntry[]>>({});

  const loadEntries = useCallback(async (options?: { force?: boolean }) => {
    if (!repoName) return;
    const cacheKey = `${repoName}::${currentPath || '/'}`;
    const cached = entriesCacheRef.current[cacheKey];
    if (cached && !options?.force) {
      setEntries(cached);
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const repoEntries = await listRepoDirectoryEntries(repoName, currentPath, true);
      entriesCacheRef.current[cacheKey] = repoEntries;
      setEntries(repoEntries);
    } catch (error) {
      Alert.alert('Failed to load repository', String(error));
    } finally {
      setLoading(false);
    }
  }, [currentPath, repoName]);

  const loadPendingChanges = useCallback(async () => {
    if (!repoName) return;
    setScanningChanges(true);
    try {
      const externalSync = await syncExternalToInternalRepo(repoName);
      if (externalSync.synced && (externalSync.updatedFileCount > 0 || externalSync.createdDirCount > 0)) {
        entriesCacheRef.current = {};
        await loadEntries({ force: true });
      }

      const matrix = await getStatusMatrix(repoName);
      const changedFiles = matrix
        .filter(([, head, workdir, stage]) => head !== workdir || workdir !== stage)
        .map(([filepath]) => filepath);
      const nextSnapshot: StatusSnapshot = {
        time: new Date().toLocaleTimeString(),
        changedFiles,
      };
      setStatusExpanded(true);
      setStatusSnapshot(nextSnapshot);
      const db = await readStatusDb();
      db[repoName] = nextSnapshot;
      await writeStatusDb(db);
      if (externalSync.synced && (externalSync.updatedFileCount > 0 || externalSync.createdDirCount > 0)) {
        showBottomToast(
          `Synced from external: ${externalSync.updatedFileCount} file(s), ${externalSync.createdDirCount} folder(s).`,
        );
      }
    } catch {
      // Keep previous snapshot if status check fails.
    } finally {
      setScanningChanges(false);
    }
  }, [loadEntries, repoName]);

  useEffect(() => {
    void loadEntries();
  }, [loadEntries]);

  useEffect(() => {
    setCurrentPath('');
    setStatusExpanded(false);
    entriesCacheRef.current = {};
  }, [repoName]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!repoName) return;
      const db = await readStatusDb();
      const snapshot = db[repoName] ?? null;
      if (cancelled) return;
      setStatusSnapshot(snapshot);
    })();
    return () => {
      cancelled = true;
    };
  }, [repoName]);

  function goUpOneLevel() {
    if (!currentPath) return;
    const lastSlash = currentPath.lastIndexOf('/');
    if (lastSlash === -1) {
      setCurrentPath('');
      return;
    }
    setCurrentPath(currentPath.slice(0, lastSlash));
  }

  function buildBreadcrumbs() {
    const parts = currentPath.split('/').filter(Boolean);
    const crumbs: Array<{ label: string; path: string }> = [{ label: 'Home', path: '' }];
    let runningPath = '';
    for (const part of parts) {
      runningPath = runningPath ? `${runningPath}/${part}` : part;
      crumbs.push({ label: part, path: runningPath });
    }
    return crumbs;
  }

  function showBottomToast(message: string) {
    if (Platform.OS === 'android') {
      ToastAndroid.showWithGravity(message, ToastAndroid.SHORT, ToastAndroid.BOTTOM);
      return;
    }
    Alert.alert('Success', message);
  }

  function isPullConflictError(error: unknown) {
    const message = String(error);
    return message.includes('CheckoutConflictError') || message.includes('would be overwritten by checkout');
  }

  function isFastForwardError(error: unknown) {
    const message = String(error);
    return message.includes('FastForwardError');
  }

  function isMergeConflictError(error: unknown) {
    const message = String(error);
    return message.includes('MergeConflictError');
  }

  function isPushRejectedError(error: unknown) {
    const message = String(error);
    return message.includes('PushRejectedError') || message.includes('not a simple fast-forward');
  }

  function extractConflictFiles(error: unknown) {
    const message = String(error);
    const match = message.match(/checkout:\s*([^\n]+)/i);
    if (!match) return [] as string[];
    return match[1]
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
  }

  function extractMergeConflictFiles(error: unknown) {
    const message = String(error);
    const match = message.match(/files?:\s*(.+?)(?:\.\s*Fix conflicts|\.$)/i);
    if (!match) return [] as string[];
    return match[1]
      .split(',')
      .map((part) => part.trim().replace(/\.+$/, ''))
      .filter(Boolean);
  }

  async function showPullConflictActions(error: unknown) {
    const files = extractConflictFiles(error);
    const allChanges = await getWorkingTreeChanges(repoName).catch(() => [] as WorkingTreeChange[]);
    const filteredChanges =
      files.length > 0 ? allChanges.filter((change) => files.includes(change.path)) : allChanges;
    const fallbackChanges =
      filteredChanges.length > 0
        ? filteredChanges
        : files.map((path) => ({
            path,
            status: 'modified' as const,
            addedPreview: [],
            removedPreview: [],
          }));

    setPullConflictFiles(files);
    setPullConflictChanges(fallbackChanges);
    setPullConflictVisible(true);
  }

  async function pullAndRefresh(options?: { fastForwardOnly?: boolean }) {
    const beforeHead = await getHeadCommitOid(repoName);
    await pullRepo(repoName, token as string, options);
    const afterHead = await getHeadCommitOid(repoName);
    await loadEntries();
    if (beforeHead !== afterHead) {
      const exportResult = await syncInternalToExternalRepo(repoName);
      if (exportResult.synced) {
        showBottomToast(`Pulled and synced ${exportResult.fileCount} file(s) to external folder.`);
      } else {
        showBottomToast('Pulled latest changes. External sync not configured.');
      }
    } else {
      showBottomToast('Already up to date.');
    }
  }

  function isMergeConflictWithHeadError(error: unknown): error is MergeConflictWithHeadError {
    return (
      typeof error === 'object' &&
      error !== null &&
      (error as MergeConflictWithHeadError).name === 'MergeConflictWithHeadError' &&
      typeof (error as MergeConflictWithHeadError).fetchHead === 'string'
    );
  }

  async function showMergeConflictActions(error: unknown) {
    if (isMergeConflictWithHeadError(error)) {
      console.log('[git-mobile][merge-conflict-modal] MergeConflictWithHeadError', {
        fetchHead: error.fetchHead,
        filepaths: error.data.filepaths,
      });
      setMergeSourceOid(error.fetchHead);
      setMergeConflictFiles(error.data.filepaths ?? []);
    } else {
      setMergeSourceOid(null);
      const filesFromError = extractMergeConflictFiles(error);
      const filesFromRepo = await getMergeConflictFiles(repoName).catch(() => [] as string[]);
      const files = filesFromRepo.length > 0 ? filesFromRepo : filesFromError;
      setMergeConflictFiles(files);
    }
    setMergeConflictVisible(true);
  }

  async function onPull() {
    if (!token || syncAction) return;
    setSyncAction('pull');
    try {
      await pullAndRefresh();
    } catch (error) {
      if (isPullConflictError(error)) {
        await showPullConflictActions(error);
      } else if (isFastForwardError(error)) {
        Alert.alert(
          'Pull needs merge',
          'Remote and local both have commits. Pull with merge to combine histories.',
          [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Pull with merge',
              onPress: () => void onPullWithMerge(),
            },
          ],
        );
      } else {
        Alert.alert('Pull failed', String(error));
      }
    } finally {
      setSyncAction(null);
    }
  }

  async function onPullWithMerge() {
    if (!token || syncAction) return;
    setSyncAction('pull');
    try {
      const before = await getRepoDebugState(repoName, token).catch(() => null);
      console.log('[git-mobile][pull-with-merge][before]', JSON.stringify(before));
      await pullAndRefresh({ fastForwardOnly: false });
      setMergeSourceOid(null);
      const after = await getRepoDebugState(repoName, token).catch(() => null);
      console.log('[git-mobile][pull-with-merge][after]', JSON.stringify(after));
      showBottomToast('Merged remote updates with local commits.');
    } catch (error) {
      const duringError = await getRepoDebugState(repoName, token).catch(() => null);
      console.log('[git-mobile][pull-with-merge][error]', String(error));
      console.log('[git-mobile][pull-with-merge][state-on-error]', JSON.stringify(duringError));
      if (error && typeof error === 'object' && 'fetchHead' in error) {
        console.log('[git-mobile][pull-with-merge][fetchHead]', (error as { fetchHead: string }).fetchHead);
      }
      if (isMergeConflictError(error) || isMergeConflictWithHeadError(error)) {
        await showMergeConflictActions(error);
      } else {
        Alert.alert('Pull with merge failed', String(error));
      }
    } finally {
      setSyncAction(null);
    }
  }

  async function onSyncAndPush() {
    if (!token || syncAction) return;
    setSyncAction('push');
    try {
      await pullAndRefresh({ fastForwardOnly: false });
      const outcome = await pushRepo(repoName, token);
      if (outcome.status === 'already_synced') {
        showBottomToast('Already synced with remote.');
      } else if (outcome.status === 'remote_ahead') {
        showBottomToast('Remote is ahead. Pull latest changes first.');
      } else if (outcome.status === 'diverged') {
        showBottomToast('Still diverged after sync. Resolve conflicts and commit merge first.');
      } else {
        showBottomToast('Synced with remote and pushed local commits.');
      }
      await loadEntries();
    } catch (error) {
      if (isMergeConflictError(error) || isMergeConflictWithHeadError(error)) {
        console.log('[git-mobile][sync-and-push][conflict]', {
          error: String(error),
          isMergeConflictWithHead: isMergeConflictWithHeadError(error),
        });
        await showMergeConflictActions(error);
      } else {
        Alert.alert('Sync and push failed', String(error));
      }
    } finally {
      setSyncAction(null);
    }
  }

  async function onResolveMergeConflict(filepath: string, strategy: MergeConflictStrategy) {
    setResolvingConflictFile(filepath);
    try {
      const beforeResolve = await getRepoDebugState(repoName, token as string).catch(() => null);
      console.log('[git-mobile][resolve-conflict][before]', {
        filepath,
        strategy,
        mergeSourceOid,
        state: JSON.stringify(beforeResolve),
      });
      await resolveMergeConflictFile(repoName, filepath, strategy);
      const exportResult = await syncInternalToExternalRepo(repoName);
      if (exportResult.synced) {
        showBottomToast(`Synced ${exportResult.fileCount} file(s) to external folder.`);
      }
      const remaining = mergeConflictFiles.filter((f) => f !== filepath);
      const afterResolve = await getRepoDebugState(repoName, token as string).catch(() => null);
      console.log('[git-mobile][resolve-conflict][after]', {
        filepath,
        strategy,
        remaining,
        mergeSourceOid,
        state: JSON.stringify(afterResolve),
      });
      setMergeConflictFiles(remaining);
      if (remaining.length === 0) {
        setMergeConflictVisible(false);
        const mergePending = mergeSourceOid !== null || (await isMergeInProgress(repoName));
        console.log('[git-mobile][resolve-conflict][post-all-resolved]', {
          mergePending,
          mergeSourceOid,
          state: JSON.stringify(afterResolve),
        });
        if (mergePending) {
          Alert.alert('Conflicts resolved', 'All merge conflicts are resolved. Commit the merge result now?', [
            { text: 'Later', style: 'cancel' },
            {
              text: 'Commit now',
              onPress: () => {
                if (!commitMessage.trim()) {
                  setCommitMessage('Merge remote updates');
                }
                void onCommit(mergeSourceOid ?? undefined);
              },
            },
          ]);
        } else {
          const state = await getRepoSyncState(repoName, token as string).catch(() => 'diverged' as const);
          if (state === 'local_ahead') {
            Alert.alert('Conflicts resolved', 'All file conflicts are resolved. You can push now.', [
              { text: 'Later', style: 'cancel' },
              {
                text: 'Push now',
                onPress: () => void onPush(),
              },
            ]);
          } else if (state === 'in_sync') {
            showBottomToast('Conflicts resolved. Repository is already in sync.');
          } else if (state === 'diverged') {
            Alert.alert(
              'Complete merge',
              'File choices were applied, but histories are still diverged. Run Pull with merge once more to finalize merge state.',
              [
                { text: 'Later', style: 'cancel' },
                {
                  text: 'Pull with merge',
                  onPress: () => void onPullWithMerge(),
                },
              ],
            );
          } else {
            Alert.alert(
              'Sync required',
              'Remote is ahead. Pull latest changes before pushing.',
              [
                { text: 'Later', style: 'cancel' },
                {
                  text: 'Pull now',
                  onPress: () => void onPull(),
                },
              ],
            );
          }
        }
      }
    } catch (error) {
      Alert.alert('Resolve failed', String(error));
    } finally {
      setResolvingConflictFile(null);
    }
  }

  async function onDiscardAndPull() {
    if (!token || syncAction) return;
    setSyncAction('pull');
    try {
      await discardLocalChanges(repoName);
      await pullAndRefresh();
    } catch (error) {
      Alert.alert('Discard and pull failed', String(error));
    } finally {
      setSyncAction(null);
    }
  }

  function onConfirmDiscardAndPull() {
    Alert.alert(
      'Discard local changes?',
      'This permanently removes your uncommitted local edits that conflict with pull.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Discard & Pull',
          style: 'destructive',
          onPress: () => void onDiscardAndPull(),
        },
      ],
    );
  }

  async function onPush() {
    if (!token || syncAction) return;
    setSyncAction('push');
    try {
      const outcome = await pushRepo(repoName, token);
      if (outcome.status === 'already_synced') {
        showBottomToast('Already synced with remote.');
      } else if (outcome.status === 'remote_ahead') {
        Alert.alert('Nothing to push', 'Remote is ahead. Pull latest changes first.');
      } else if (outcome.status === 'diverged') {
        Alert.alert(
          'Push needs sync',
          'Local and remote have diverged commits. Pull with merge to combine histories.',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Sync & Push', onPress: () => void onSyncAndPush() },
          ],
        );
      } else {
        showBottomToast('New commits pushed to remote.');
      }
      await loadEntries();
    } catch (error) {
      if (isPushRejectedError(error)) {
        const mergePending = await isMergeInProgress(repoName);
        const unresolvedConflicts = await getMergeConflictFiles(repoName).catch(() => [] as string[]);
        if (mergePending || unresolvedConflicts.length > 0) {
          if (unresolvedConflicts.length > 0) {
            setMergeConflictFiles(unresolvedConflicts);
            setMergeConflictVisible(true);
          } else {
            Alert.alert('Finish merge first', 'Commit the resolved merge result before pushing.', [
              { text: 'Later', style: 'cancel' },
              {
                text: 'Commit now',
                onPress: () => {
                  if (!commitMessage.trim()) {
                    setCommitMessage('Merge remote updates');
                  }
                  void onCommit(mergeSourceOid ?? undefined);
                },
              },
            ]);
          }
        } else {
          Alert.alert(
            'Push needs sync',
            'Remote has new commits. Pull with merge and retry push?',
            [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Sync & Push', onPress: () => void onSyncAndPush() },
            ],
          );
        }
      } else {
        Alert.alert('Push failed', String(error));
      }
    } finally {
      setSyncAction(null);
    }
  }

  async function onCommit(mergeParentOid?: string) {
    if (!commitMessage.trim()) {
      Alert.alert('Commit message required', 'Please enter a commit message.');
      return;
    }

    try {
      const matrix = await getStatusMatrix(repoName);
      const hasChanges = matrix.some(([, head, workdir, stage]) => head !== workdir || workdir !== stage);
      const mergeInProgress = await isMergeInProgress(repoName);
      const inMergeFlow = mergeSourceOid !== null || mergeParentOid;
      if (!hasChanges && !mergeInProgress && !inMergeFlow) {
        showBottomToast('No changes to commit. You can try Push.');
        return;
      }
      if (mergeParentOid) {
        console.log('[git-mobile][commit] merge commit', { mergeParentOid });
      }
      const sha = await commitAll(repoName, commitMessage, mergeParentOid ? { mergeParentOid } : undefined);
      setMergeSourceOid(null);
      Alert.alert('Commit created', `New commit: ${sha.slice(0, 7)}`);
      await loadEntries();
    } catch (error) {
      const message = String(error);
      if (message.toLowerCase().includes('no changes') || message.toLowerCase().includes('nothing to commit')) {
        showBottomToast('No changes to commit.');
        return;
      }
      Alert.alert('Commit failed', message);
    }
  }

  const changedCount = statusSnapshot?.changedFiles.length ?? 0;
  const isPulling = syncAction === 'pull';
  const isPushing = syncAction === 'push';
  const isSyncing = !!syncAction;

  return (
    <View style={styles.container}>
      <Stack.Screen
        options={{
          title: displayRepoName || 'Repository',
          headerRight: () => (
            <Pressable
              style={styles.headerStatusButton}
              onPress={() => void loadPendingChanges()}
              disabled={scanningChanges}>
              <Text style={styles.headerStatusButtonText}>{scanningChanges ? 'Checking...' : 'Get status'}</Text>
            </Pressable>
          ),
        }}
      />
      <View style={styles.row}>
        <Pressable
          style={({ pressed }) => [
            styles.syncButton,
            (pressed || isPulling) && styles.syncButtonPressed,
            isSyncing && styles.syncButtonDisabled,
          ]}
          onPress={onPull}
          disabled={isSyncing}>
          <Text style={styles.syncButtonText}>{isPulling ? 'Pulling...' : 'Pull'}</Text>
        </Pressable>
        <Pressable
          style={({ pressed }) => [
            styles.syncButton,
            (pressed || isPushing) && styles.syncButtonPressed,
            isSyncing && styles.syncButtonDisabled,
          ]}
          onPress={onPush}
          disabled={isSyncing}>
          <Text style={styles.syncButtonText}>{isPushing ? 'Pushing...' : 'Push'}</Text>
        </Pressable>
        <Pressable
          style={styles.syncButton}
          onPress={() =>
            router.push({
              pathname: '/repo/[name]/commits',
              params: { name: repoName },
            })
          }>
          <Text style={styles.syncButtonText}>Commits</Text>
        </Pressable>
      </View>

      {statusSnapshot ? (
        <View style={styles.historyWrap}>
          <Pressable style={styles.historyHeader} onPress={() => setStatusExpanded((prev) => !prev)}>
            <Text style={styles.historyTitle} numberOfLines={1} ellipsizeMode="tail">
              Status • {changedCount} file(s)
            </Text>
            <Text style={styles.historyChevron}>{statusExpanded ? '▾' : '▸'}</Text>
          </Pressable>
          {statusExpanded ? (
            <View style={styles.historyCard}>
              <Text style={styles.historyMeta}>Last checked: {statusSnapshot.time}</Text>
              {changedCount === 0 ? (
                <Text style={styles.historyMeta}>No file changes.</Text>
              ) : (
                <View style={styles.changedFilesList}>
                  {statusSnapshot.changedFiles.map((file) => (
                    <Pressable
                      key={file}
                      style={({ pressed }) => [styles.changedFileButton, pressed && styles.changedFileButtonPressed]}
                      onPress={() =>
                        router.push({
                          pathname: '/repo/[name]/file',
                          params: { name: repoName, path: file, mode: 'changes' },
                        })
                      }>
                      <Text style={styles.changedFileItem}>• {file}</Text>
                    </Pressable>
                  ))}
                </View>
              )}
            </View>
          ) : null}
        </View>
      ) : null}
      <TextInput
        value={commitMessage}
        onChangeText={setCommitMessage}
        style={styles.input}
        placeholder="Commit message"
        placeholderTextColor="#8b949e"
      />
      <Pressable style={styles.commitButton} onPress={() => void onCommit()}>
        <Text style={styles.commitText}>Commit all tracked changes</Text>
      </Pressable>

      <View style={styles.filesHeaderRow}>
        {currentPath ? (
          <Pressable style={styles.backButton} onPress={goUpOneLevel}>
            <Ionicons name="arrow-back" size={14} color="#c9d1d9" />
          </Pressable>
        ) : null}
        <ScrollView
          style={styles.breadcrumbScroll}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.breadcrumbWrap}>
          {buildBreadcrumbs().map((crumb, index) => (
            <View key={`${crumb.path}:${index}`} style={styles.breadcrumbItemWrap}>
              <Pressable
                style={({ pressed }) => [
                  styles.breadcrumbButton,
                  crumb.path === currentPath && styles.breadcrumbButtonActive,
                  pressed && styles.breadcrumbButtonPressed,
                ]}
                onPress={() => setCurrentPath(crumb.path)}>
                {crumb.path === '' ? (
                  <Ionicons
                    name="home"
                    size={13}
                    color={crumb.path === currentPath ? '#58a6ff' : '#c9d1d9'}
                  />
                ) : (
                  <Text
                    style={[
                      styles.breadcrumbText,
                      crumb.path === currentPath && styles.breadcrumbTextActive,
                    ]}>
                    {crumb.label}
                  </Text>
                )}
              </Pressable>
              {index < buildBreadcrumbs().length - 1 ? (
                <Ionicons name="chevron-forward" size={12} color="#8b949e" />
              ) : null}
            </View>
          ))}
        </ScrollView>
      </View>
      <FlatList
        data={entries}
        keyExtractor={(item) => `${item.kind}:${item.path}`}
        refreshing={loading}
        onRefresh={() => void loadEntries({ force: true })}
        ListEmptyComponent={
          !loading ? <Text style={styles.empty}>No markdown files found in this folder.</Text> : null
        }
        renderItem={({ item }) => (
          <Pressable
            style={styles.file}
            onPress={() => {
              if (item.kind === 'folder') {
                setCurrentPath(item.path);
                return;
              }
              router.push({
                pathname: '/repo/[name]/file',
                params: { name: repoName, path: item.path },
              });
            }}>
            <Text style={styles.fileText}>
              {item.kind === 'folder' ? '📁' : '📄'} {item.name}
            </Text>
          </Pressable>
        )}
      />
      <Modal
        visible={pullConflictVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setPullConflictVisible(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Pull blocked by local changes</Text>
            <Text style={styles.modalBody}>
              Commit local changes first, or discard them and pull again.
            </Text>
            <Text style={styles.modalSectionTitle}>
              Conflicting files ({pullConflictFiles.length || pullConflictChanges.length})
            </Text>
            <ScrollView style={styles.modalList} contentContainerStyle={styles.modalListContent}>
              {pullConflictChanges.map((change) => (
                <View key={change.path} style={styles.modalFileRow}>
                  <Text style={styles.modalFilePath}>{change.path}</Text>
                  <Text style={styles.modalFileStatus}>{change.status}</Text>
                  {change.removedPreview.length > 0 ? (
                    <View style={[styles.modalPreviewBlock, styles.modalRemovedBlock]}>
                      {change.removedPreview.slice(0, 8).map((line, index) => (
                        <Text key={`${change.path}-r-${index}`} style={styles.modalRemovedLine}>
                          - {line || ' '}
                        </Text>
                      ))}
                    </View>
                  ) : null}
                  {change.addedPreview.length > 0 ? (
                    <View style={[styles.modalPreviewBlock, styles.modalAddedBlock]}>
                      {change.addedPreview.slice(0, 8).map((line, index) => (
                        <Text key={`${change.path}-a-${index}`} style={styles.modalAddedLine}>
                          + {line || ' '}
                        </Text>
                      ))}
                    </View>
                  ) : null}
                </View>
              ))}
            </ScrollView>
            <View style={styles.modalActionsRow}>
              <Pressable style={styles.modalCancelButton} onPress={() => setPullConflictVisible(false)}>
                <Text style={styles.modalCancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={styles.modalCommitButton}
                onPress={() => {
                  setPullConflictVisible(false);
                  void onCommit();
                }}>
                <Text style={styles.modalCommitText}>Commit first</Text>
              </Pressable>
            </View>
            <Pressable
              style={styles.modalDiscardButton}
              onPress={() => {
                setPullConflictVisible(false);
                onConfirmDiscardAndPull();
              }}>
              <Text style={styles.modalDiscardText}>Discard & Pull</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
      <Modal
        visible={mergeConflictVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setMergeConflictVisible(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Resolve merge conflicts</Text>
            <Text style={styles.modalBody}>Pick local or remote version for each conflicted file.</Text>
            <Text style={styles.modalSectionTitle}>Conflicted files ({mergeConflictFiles.length})</Text>
            <ScrollView style={styles.modalList} contentContainerStyle={styles.modalListContent}>
              {mergeConflictFiles.map((filepath) => {
                const busy = resolvingConflictFile === filepath;
                return (
                  <View key={filepath} style={styles.modalFileRow}>
                    <Text style={styles.modalFilePath}>{filepath}</Text>
                    <View style={styles.modalConflictActions}>
                      <Pressable
                        style={({ pressed }) => [
                          styles.modalSmallButton,
                          pressed && styles.modalSmallButtonPressed,
                          busy && styles.modalSmallButtonDisabled,
                        ]}
                        disabled={!!resolvingConflictFile}
                        onPress={() => void onResolveMergeConflict(filepath, 'local')}>
                        <Text style={styles.modalSmallButtonText}>Use local</Text>
                      </Pressable>
                      <Pressable
                        style={({ pressed }) => [
                          styles.modalSmallButton,
                          pressed && styles.modalSmallButtonPressed,
                          busy && styles.modalSmallButtonDisabled,
                        ]}
                        disabled={!!resolvingConflictFile}
                        onPress={() => void onResolveMergeConflict(filepath, 'remote')}>
                        <Text style={styles.modalSmallButtonText}>Use remote</Text>
                      </Pressable>
                      <Pressable
                        style={({ pressed }) => [
                          styles.modalSmallButton,
                          pressed && styles.modalSmallButtonPressed,
                        ]}
                        disabled={!!resolvingConflictFile}
                        onPress={() => {
                          router.push({
                            pathname: '/repo/[name]/file',
                            params: { name: repoName, path: filepath, mode: 'changes' },
                          });
                        }}>
                        <Text style={styles.modalSmallButtonText}>Open</Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })}
            </ScrollView>
            <Pressable style={styles.modalCloseButton} onPress={() => setMergeConflictVisible(false)}>
              <Text style={styles.modalCancelText}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, paddingHorizontal: 14, paddingBottom: 14, paddingTop: 0, gap: 10 },
  row: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  syncButton: {
    backgroundColor: '#0969da',
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  syncButtonPressed: {
    backgroundColor: '#0550ae',
    transform: [{ scale: 0.98 }],
  },
  syncButtonDisabled: {
    opacity: 0.7,
  },
  syncButtonText: { color: '#fff', fontWeight: '700' },
  headerStatusButton: {
    backgroundColor: '#161b22',
    borderWidth: 1,
    borderColor: '#30363d',
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  headerStatusButtonText: { color: '#fff', fontWeight: '700', fontSize: 12 },
  historyWrap: { borderWidth: 1, borderColor: '#30363d', borderRadius: 8, padding: 8, gap: 8 },
  historyHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  historyTitle: { color: '#f0f6fc', fontWeight: '700', flex: 1, marginRight: 8 },
  historyChevron: { color: '#c9d1d9', fontSize: 16 },
  historyCard: { borderWidth: 1, borderColor: '#30363d', borderRadius: 8, padding: 8, gap: 4 },
  historyMeta: { color: '#8b949e', fontSize: 12 },
  changedFilesList: { marginTop: 6, gap: 4 },
  changedFileItem: { color: '#c9d1d9', fontSize: 12 },
  changedFileButton: {
    borderWidth: 1,
    borderColor: '#30363d',
    borderRadius: 6,
    paddingVertical: 6,
    paddingHorizontal: 8,
    backgroundColor: '#161b22',
  },
  changedFileButtonPressed: {
    opacity: 0.8,
  },
  input: {
    borderWidth: 1,
    borderColor: '#d0d7de',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 10,
    color: '#f0f6fc',
  },
  commitButton: { backgroundColor: '#1a7f37', borderRadius: 8, alignItems: 'center', paddingVertical: 10 },
  commitText: { color: '#fff', fontWeight: '700' },
  filesHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 },
  backButton: {
    borderWidth: 1,
    borderColor: '#30363d',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
    backgroundColor: '#161b22',
  },
  backButtonText: { color: '#c9d1d9', fontWeight: '600' },
  breadcrumbScroll: { flex: 1, maxHeight: 34 },
  breadcrumbWrap: { alignItems: 'center', gap: 6, paddingRight: 8 },
  breadcrumbItemWrap: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  breadcrumbButton: {
    borderWidth: 1,
    borderColor: '#30363d',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
    backgroundColor: '#161b22',
    alignItems: 'center',
    justifyContent: 'center',
  },
  breadcrumbButtonActive: {
    borderColor: '#1f6feb',
    backgroundColor: '#0d1f35',
  },
  breadcrumbButtonPressed: {
    opacity: 0.85,
  },
  breadcrumbText: { color: '#c9d1d9', fontSize: 12, fontWeight: '700' },
  breadcrumbTextActive: { color: '#58a6ff' },
  empty: { color: '#8b949e', marginTop: 10 },
  file: {
    borderWidth: 1,
    borderColor: '#d0d7de',
    borderRadius: 8,
    padding: 10,
    marginBottom: 8,
  },
  fileText: {
    color: '#f0f6fc',
    fontSize: 14,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  modalCard: {
    borderWidth: 1,
    borderColor: '#30363d',
    borderRadius: 12,
    backgroundColor: '#0d1117',
    padding: 14,
    maxHeight: '80%',
    gap: 10,
  },
  modalTitle: { color: '#f0f6fc', fontSize: 18, fontWeight: '800' },
  modalBody: { color: '#c9d1d9', fontSize: 13 },
  modalSectionTitle: { color: '#8b949e', fontSize: 12, fontWeight: '700' },
  modalList: {
    borderWidth: 1,
    borderColor: '#30363d',
    borderRadius: 8,
    backgroundColor: '#161b22',
    maxHeight: 210,
  },
  modalListContent: { padding: 8, gap: 6 },
  modalFileRow: {
    borderWidth: 1,
    borderColor: '#30363d',
    borderRadius: 8,
    backgroundColor: '#0d1117',
    paddingVertical: 7,
    paddingHorizontal: 9,
    gap: 4,
  },
  modalFilePath: { color: '#f0f6fc', fontSize: 12 },
  modalFileStatus: { color: '#8b949e', fontSize: 11, textTransform: 'uppercase' },
  modalPreviewBlock: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 6,
    gap: 3,
    marginTop: 2,
  },
  modalRemovedBlock: { borderColor: '#5f1d1d', backgroundColor: '#1f1315' },
  modalAddedBlock: { borderColor: '#1f6f3f', backgroundColor: '#0f1f16' },
  modalRemovedLine: { color: '#ffb3ad', fontSize: 11 },
  modalAddedLine: { color: '#7ee787', fontSize: 11 },
  modalActionsRow: { flexDirection: 'row', gap: 8 },
  modalConflictActions: { flexDirection: 'row', gap: 6, marginTop: 4 },
  modalSmallButton: {
    borderWidth: 1,
    borderColor: '#30363d',
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 8,
    backgroundColor: '#161b22',
  },
  modalSmallButtonPressed: {
    opacity: 0.85,
  },
  modalSmallButtonDisabled: {
    opacity: 0.6,
  },
  modalSmallButtonText: { color: '#c9d1d9', fontSize: 12, fontWeight: '700' },
  modalCancelButton: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#30363d',
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
    backgroundColor: '#161b22',
  },
  modalCloseButton: {
    borderWidth: 1,
    borderColor: '#30363d',
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#161b22',
  },
  modalCancelText: { color: '#c9d1d9', fontWeight: '700' },
  modalCommitButton: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#0969da',
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
    backgroundColor: '#0969da',
  },
  modalCommitText: { color: '#fff', fontWeight: '700' },
  modalDiscardButton: {
    borderWidth: 1,
    borderColor: '#da3633',
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
    backgroundColor: '#2d0c0b',
  },
  modalDiscardText: { color: '#ff7b72', fontWeight: '700' },
});

import { router } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, FlatList, Platform, Pressable, StyleSheet, Text, ToastAndroid, View } from 'react-native';

import { useAuth } from '@/context/auth-context';
import { discardLocalChanges, pullRepo, pushRepo } from '@/lib/git';
import { listLocalRepos } from '@/lib/repo-storage';

export default function LocalReposScreen() {
  const { token } = useAuth();
  const [repos, setRepos] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncingRepo, setSyncingRepo] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const local = await listLocalRepos();
      setRepos(local);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function showBottomToast(message: string) {
    if (Platform.OS === 'android') {
      ToastAndroid.showWithGravity(message, ToastAndroid.SHORT, ToastAndroid.BOTTOM);
      return;
    }
    Alert.alert('Info', message);
  }

  function isPullConflictError(error: unknown) {
    const message = String(error);
    return message.includes('CheckoutConflictError') || message.includes('would be overwritten by checkout');
  }

  function isFastForwardError(error: unknown) {
    const message = String(error);
    return message.includes('FastForwardError');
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

  function showPullConflictActions(repoKey: string, error: unknown) {
    const files = extractConflictFiles(error);
    const filePreview =
      files.length > 0
        ? `\n\nConflicting files:\n${files
            .slice(0, 4)
            .map((file) => `• ${file}`)
            .join('\n')}${files.length > 4 ? `\n• +${files.length - 4} more` : ''}`
        : '';

    Alert.alert(
      'Pull blocked by local changes',
      `Commit local changes first, or discard them and pull again.${filePreview}`,
      [
        {
          text: 'Commit first',
          onPress: () => router.push(`/repo/${encodeURIComponent(repoKey)}`),
        },
        {
          text: 'Discard & Pull',
          style: 'destructive',
          onPress: () => {
            Alert.alert(
              'Discard local changes?',
              'This permanently removes your uncommitted local edits that conflict with pull.',
              [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Discard & Pull',
                  style: 'destructive',
                  onPress: () => void onDiscardAndPull(repoKey),
                },
              ],
            );
          },
        },
        { text: 'Cancel', style: 'cancel' },
      ],
    );
  }

  async function onPull(repoKey: string) {
    if (!token) return;
    setSyncingRepo(`${repoKey}:pull`);
    try {
      await pullRepo(repoKey, token);
      showBottomToast('Repository updated from remote.');
      await load();
    } catch (error) {
      if (isPullConflictError(error)) {
        showPullConflictActions(repoKey, error);
      } else if (isFastForwardError(error)) {
        Alert.alert(
          'Pull needs merge',
          'Remote and local both have commits. Pull with merge to combine histories.',
          [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Pull with merge',
              onPress: () => void onPullWithMerge(repoKey),
            },
          ],
        );
      } else {
        Alert.alert('Pull failed', String(error));
      }
    } finally {
      setSyncingRepo(null);
    }
  }

  async function onPullWithMerge(repoKey: string) {
    if (!token) return;
    setSyncingRepo(`${repoKey}:pull`);
    try {
      await pullRepo(repoKey, token, { fastForwardOnly: false });
      showBottomToast('Merged remote updates with local commits.');
      await load();
    } catch (error) {
      Alert.alert('Pull with merge failed', String(error));
    } finally {
      setSyncingRepo(null);
    }
  }

  async function onDiscardAndPull(repoKey: string) {
    if (!token) return;
    setSyncingRepo(`${repoKey}:pull`);
    try {
      await discardLocalChanges(repoKey);
      await pullRepo(repoKey, token);
      showBottomToast('Discarded local changes and pulled latest.');
      await load();
    } catch (error) {
      Alert.alert('Discard and pull failed', String(error));
    } finally {
      setSyncingRepo(null);
    }
  }

  async function onPush(repoKey: string) {
    if (!token) return;
    setSyncingRepo(`${repoKey}:push`);
    try {
      const result = await pushRepo(repoKey, token);
      if (result.status === 'already_synced') {
        showBottomToast('Already synced with remote.');
      } else if (result.status === 'remote_ahead') {
        showBottomToast('Remote is ahead. Pull latest changes first.');
      } else if (result.status === 'diverged') {
        Alert.alert(
          'Push needs sync',
          'Local and remote have diverged commits. Open repo and run Pull with merge.',
          [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Open repo',
              onPress: () => router.push(`/repo/${encodeURIComponent(repoKey)}`),
            },
          ],
        );
      } else {
        showBottomToast('New commits pushed to remote.');
      }
      await load();
    } catch (error) {
      if (isPushRejectedError(error)) {
        Alert.alert(
          'Push needs sync',
          'Remote has new commits. Open repo and run Pull with merge first, then push again.',
          [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Open repo',
              onPress: () => router.push(`/repo/${encodeURIComponent(repoKey)}`),
            },
          ],
        );
      } else {
        Alert.alert('Push failed', String(error));
      }
    } finally {
      setSyncingRepo(null);
    }
  }

  return (
    <View style={styles.container}>
      <Text style={styles.header}>Local Repositories</Text>
      <FlatList
        data={repos}
        keyExtractor={(item) => item}
        refreshing={loading}
        onRefresh={load}
        ListEmptyComponent={!loading ? <Text style={styles.empty}>No local repos yet.</Text> : null}
        renderItem={({ item }) => {
          const parts = item.split('/');
          const repoName = parts[parts.length - 1] || item;
          const isPulling = syncingRepo === `${item}:pull`;
          const isPushing = syncingRepo === `${item}:push`;
          const isBusy = !!syncingRepo;
          return (
            <Pressable style={styles.card} onPress={() => router.push(`/repo/${encodeURIComponent(item)}`)}>
              <View style={styles.row}>
                <Text style={styles.repoLine} numberOfLines={1} ellipsizeMode="tail">
                  <Text style={styles.name}>{repoName}</Text>
                  <Text style={styles.path}>  {item}</Text>
                </Text>
                <View style={styles.actionsRow}>
                <Pressable
                  style={({ pressed }) => [
                    styles.pullButton,
                    (pressed || isPulling) && styles.actionButtonPressed,
                    isBusy && styles.actionButtonDisabled,
                  ]}
                  onPress={(event) => {
                    event.stopPropagation();
                    void onPull(item);
                  }}
                  disabled={isBusy}>
                  <Text style={styles.actionButtonText}>{isPulling ? 'Pulling...' : 'Pull'}</Text>
                </Pressable>
                <Pressable
                  style={({ pressed }) => [
                    styles.pushButton,
                    (pressed || isPushing) && styles.actionButtonPressed,
                    isBusy && styles.actionButtonDisabled,
                  ]}
                  onPress={(event) => {
                    event.stopPropagation();
                    void onPush(item);
                  }}
                  disabled={isBusy}>
                  <Text style={styles.actionButtonText}>{isPushing ? 'Pushing...' : 'Push'}</Text>
                </Pressable>
                </View>
              </View>
            </Pressable>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 14, gap: 10 },
  header: { fontSize: 20, fontWeight: '700', color: '#f0f6fc' },
  empty: { textAlign: 'center', color: '#666', marginTop: 24 },
  card: {
    borderWidth: 1,
    borderColor: '#d0d7de',
    borderRadius: 10,
    padding: 12,
    marginBottom: 10,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  repoLine: {
    flex: 1,
  },
  name: { fontSize: 16, fontWeight: '700', color: '#f0f6fc' },
  path: { color: '#8b949e', fontSize: 13 },
  actionsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  pullButton: {
    backgroundColor: '#0969da',
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  pushButton: {
    backgroundColor: '#1f6feb',
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  actionButtonPressed: {
    opacity: 0.85,
    transform: [{ scale: 0.98 }],
  },
  actionButtonDisabled: {
    opacity: 0.65,
  },
  actionButtonText: { color: '#fff', fontWeight: '700' },
});

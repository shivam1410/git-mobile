import Ionicons from '@expo/vector-icons/Ionicons';
import * as SecureStore from 'expo-secure-store';
import { router, useFocusEffect } from 'expo-router';
import * as FileSystem from 'expo-file-system/legacy';
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, FlatList, Platform, Pressable, StyleSheet, Text, ToastAndroid, View } from 'react-native';

import { useAuth } from '@/context/auth-context';
import { exportLocalDirToSaf, setExternalRepoUri } from '@/lib/external-sync';
import { cloneRepo, getLocalRepoDir } from '@/lib/git';
import { type GitHubRepo, fetchRepos } from '@/lib/github-api';
import { ensureRepoRootDir, listLocalRepos } from '@/lib/repo-storage';

const CLONE_DIRECTORY_URI_KEY = 'git_mobile_clone_directory_uri';

export default function RemoteReposScreen() {
  const { token } = useAuth();
  const [repos, setRepos] = useState<GitHubRepo[]>([]);
  const [localRepoKeys, setLocalRepoKeys] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [cloningRepo, setCloningRepo] = useState<string | null>(null);
  const [visibilityFilter, setVisibilityFilter] = useState<'all' | 'public' | 'private'>('private');
  const [cloneDirectoryUri, setCloneDirectoryUri] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const savedUri = await SecureStore.getItemAsync(CLONE_DIRECTORY_URI_KEY);
      if (savedUri) {
        setCloneDirectoryUri(savedUri);
      }
    })();
  }, []);

  const loadRepos = useCallback(async () => {
    if (!token) {
      return;
    }
    setLoading(true);
    try {
      const [data, local] = await Promise.all([fetchRepos(token), listLocalRepos()]);
      setRepos(data);
      setLocalRepoKeys(local);
    } catch (error) {
      Alert.alert('Failed to load repositories', String(error));
    } finally {
      setLoading(false);
    }
  }, [token]);

  useFocusEffect(
    useCallback(() => {
      void loadRepos();
    }, [loadRepos]),
  );

  async function requestNativeCloneDirectory() {
    if (Platform.OS !== 'android') {
      Alert.alert('Android only', 'Native folder picker is currently enabled for Android only.');
      return null;
    }

    const permission = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync(
      cloneDirectoryUri,
    );

    if (!permission.granted || !permission.directoryUri) {
      return null;
    }

    setCloneDirectoryUri(permission.directoryUri);
    await SecureStore.setItemAsync(CLONE_DIRECTORY_URI_KEY, permission.directoryUri);
    return permission.directoryUri;
  }

  async function handleClone(repo: GitHubRepo) {
    if (!token) return;
    const directoryUri = await requestNativeCloneDirectory();
    if (!directoryUri) {
      return;
    }

    setCloningRepo(repo.full_name);
    let targetRepoUri: string | null = null;
    try {
      await ensureRepoRootDir();
      const localRepoDir = getLocalRepoDir(repo.name);
      const localRepoInfo = await FileSystem.getInfoAsync(localRepoDir);
      if (localRepoInfo.exists) {
        if (!localRepoInfo.isDirectory) {
          Alert.alert(
            'Clone blocked',
            `A file already exists at "${repo.name}" local path. Remove it before cloning.`,
          );
          return;
        }

        const existingEntries = await FileSystem.readDirectoryAsync(localRepoDir);
        const hasGitFolder = existingEntries.includes('.git');
        const hasWorkingFiles = existingEntries.some((entry) => entry !== '.git');
        const isEmpty = existingEntries.length === 0;

        if (hasGitFolder) {
          if (hasWorkingFiles) {
            Alert.alert(
              'Clone blocked',
              `Local repo "${repo.name}" already exists. Delete it first if you want to re-clone.`,
            );
            return;
          }

          // Partial failed clone can leave only .git metadata. Clean and retry.
          await FileSystem.deleteAsync(localRepoDir, { idempotent: true });
        }

        if (isEmpty) {
          // A previous failed attempt can leave an empty placeholder directory.
          await FileSystem.deleteAsync(localRepoDir, { idempotent: true });
        } else {
          Alert.alert(
            'Clone blocked',
            `Local folder "${repo.name}" exists with files. Clear it before cloning to avoid overwrite.`,
          );
          return;
        }
      }

      try {
        targetRepoUri = await FileSystem.StorageAccessFramework.makeDirectoryAsync(
          directoryUri,
          repo.name,
        );
      } catch {
        Alert.alert(
          'Clone blocked',
          `A folder named "${repo.name}" already exists in the selected destination.`,
        );
        return;
      }

      await cloneRepo({
        repoName: repo.name,
        url: repo.clone_url,
        token,
        folderName: 'default',
        defaultBranch: repo.default_branch,
      });

      await exportLocalDirToSaf(localRepoDir, targetRepoUri);
      await setExternalRepoUri(`default/${repo.name}`, targetRepoUri);

      ToastAndroid.show(
        `${repo.full_name} cloned and exported to selected folder.`,
        ToastAndroid.LONG,
      );
    } catch (error) {
      if (targetRepoUri) {
        // Safety guard: only clean up a child repo folder, never the selected root folder.
        const safeToDelete =
          targetRepoUri !== directoryUri && String(targetRepoUri).includes(repo.name);
        if (safeToDelete) {
          await FileSystem.StorageAccessFramework.deleteAsync(targetRepoUri, { idempotent: true });
        }
      }
      Alert.alert('Clone failed', String(error));
    } finally {
      setCloningRepo(null);
    }
  }

  const filteredRepos = repos.filter((repo) => {
    if (visibilityFilter === 'public') return !repo.private;
    if (visibilityFilter === 'private') return repo.private;
    return true;
  });

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <Text style={styles.header}>GitHub Repositories</Text>
        <Pressable style={styles.refreshButton} onPress={loadRepos} disabled={loading}>
          <Ionicons
            name={loading ? 'sync' : 'refresh'}
            size={20}
            color="#f0f6fc"
            style={loading ? styles.refreshIconSpinning : undefined}
          />
        </Pressable>
      </View>
      <View style={styles.filterRow}>
        <Pressable
          style={[styles.filterButton, visibilityFilter === 'private' && styles.filterButtonActive]}
          onPress={() => setVisibilityFilter('private')}>
          <Text style={[styles.filterText, visibilityFilter === 'private' && styles.filterTextActive]}>
            Private
          </Text>
        </Pressable>
        <Pressable
          style={[styles.filterButton, visibilityFilter === 'all' && styles.filterButtonActive]}
          onPress={() => setVisibilityFilter('all')}>
          <Text style={[styles.filterText, visibilityFilter === 'all' && styles.filterTextActive]}>All</Text>
        </Pressable>
        <Pressable
          style={[styles.filterButton, visibilityFilter === 'public' && styles.filterButtonActive]}
          onPress={() => setVisibilityFilter('public')}>
          <Text style={[styles.filterText, visibilityFilter === 'public' && styles.filterTextActive]}>
            Public
          </Text>
        </Pressable>
      </View>
      <FlatList
        data={filteredRepos}
        refreshing={loading}
        onRefresh={loadRepos}
        keyExtractor={(item) => String(item.id)}
        ListEmptyComponent={!loading ? <Text style={styles.empty}>No repositories found.</Text> : null}
        renderItem={({ item }) => {
          const isCloning = cloningRepo === item.full_name;
          const isCloned = localRepoKeys.some((key) => key === item.name || key.endsWith(`/${item.name}`));
          return (
            <View style={styles.card}>
              <Pressable onPress={() => router.push(`/repo/${encodeURIComponent(item.name)}`)}>
                <Text style={styles.name}>{item.name}</Text>
                <Text style={styles.subName}>{item.full_name}</Text>
              </Pressable>
              <Text style={styles.meta}>{item.private ? 'Private' : 'Public'}</Text>
              {isCloned ? (
                <View style={styles.clonedPill}>
                  <Ionicons name="checkmark-circle" size={16} color="#2ea043" />
                  <Text style={styles.clonedPillText}>Cloned</Text>
                </View>
              ) : (
                <Pressable style={styles.button} onPress={() => handleClone(item)} disabled={isCloning}>
                  <Text style={styles.buttonText}>{isCloning ? 'Cloning...' : 'Clone to device'}</Text>
                </Pressable>
              )}
            </View>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 14, gap: 10 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  header: { fontSize: 20, fontWeight: '700', color: '#f0f6fc' },
  filterRow: { flexDirection: 'row', gap: 8 },
  filterButton: {
    borderWidth: 1,
    borderColor: '#30363d',
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 10,
    backgroundColor: '#161b22',
  },
  filterButtonActive: {
    backgroundColor: '#0969da',
    borderColor: '#0969da',
  },
  filterText: { color: '#c9d1d9', fontWeight: '600' },
  filterTextActive: { color: '#fff' },
  refreshButton: {
    backgroundColor: '#21262d',
    borderWidth: 1,
    borderColor: '#30363d',
    borderRadius: 12,
    width: 50,
    height: 50,
    alignItems: 'center',
    justifyContent: 'center',
  },
  refreshIconSpinning: {
    opacity: 0.7,
  },
  empty: { textAlign: 'center', color: '#666', marginTop: 24 },
  card: {
    borderWidth: 1,
    borderColor: '#d0d7de',
    borderRadius: 10,
    padding: 12,
    gap: 8,
    marginBottom: 10,
  },
  name: { fontSize: 17, fontWeight: '700', color: '#f0f6fc' },
  subName: { fontSize: 12, color: '#8b949e', marginTop: 2 },
  meta: { color: '#c9d1d9' },
  button: { backgroundColor: '#0969da', paddingVertical: 10, borderRadius: 8, alignItems: 'center' },
  buttonText: { color: '#fff', fontWeight: '700' },
  clonedPill: {
    borderWidth: 1,
    borderColor: '#2ea043',
    borderRadius: 999,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 10,
    backgroundColor: '#0d2217',
  },
  clonedPillText: { color: '#2ea043', fontWeight: '700' },
});

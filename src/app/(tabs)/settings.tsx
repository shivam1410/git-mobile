import { router } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, FlatList, Platform, Pressable, StyleSheet, Text, ToastAndroid, View } from 'react-native';

import { useAuth } from '@/context/auth-context';
import { removeExternalRepoUri } from '@/lib/external-sync';
import { deleteLocalRepo, listLocalRepos } from '@/lib/repo-storage';

export default function SettingsScreen() {
  const { user, signOut } = useAuth();
  const [busy, setBusy] = useState(false);
  const [repos, setRepos] = useState<string[]>([]);
  const [loadingRepos, setLoadingRepos] = useState(true);
  const [deletingRepo, setDeletingRepo] = useState<string | null>(null);

  const loadRepos = useCallback(async () => {
    setLoadingRepos(true);
    try {
      const local = await listLocalRepos();
      setRepos(local);
    } finally {
      setLoadingRepos(false);
    }
  }, []);

  useEffect(() => {
    void loadRepos();
  }, [loadRepos]);

  function showBottomToast(message: string) {
    if (Platform.OS === 'android') {
      ToastAndroid.showWithGravity(message, ToastAndroid.SHORT, ToastAndroid.BOTTOM);
      return;
    }
    Alert.alert('Info', message);
  }

  async function onLogout() {
    setBusy(true);
    try {
      await signOut();
      router.replace('/login');
    } catch (error) {
      Alert.alert('Logout failed', String(error));
    } finally {
      setBusy(false);
    }
  }

  function onDeleteRepo(repoKey: string) {
    Alert.alert(
      'Delete local repository',
      `Remove "${repoKey}" from app storage? This will delete local files only.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setDeletingRepo(repoKey);
              try {
                await deleteLocalRepo(repoKey);
                await removeExternalRepoUri(repoKey);
                showBottomToast('Local repository deleted.');
                await loadRepos();
              } catch (error) {
                Alert.alert('Delete failed', String(error));
              } finally {
                setDeletingRepo(null);
              }
            })();
          },
        },
      ],
    );
  }

  return (
    <View style={styles.container}>
      <Text style={styles.header}>Settings</Text>
      <View style={styles.card}>
        <Text style={styles.label}>Signed in as</Text>
        <Text style={styles.value}>{user?.login ?? 'Unknown user'}</Text>
      </View>
      <View style={styles.card}>
        <Text style={styles.value}>Manage Local Repositories</Text>
        <FlatList
          data={repos}
          keyExtractor={(item) => item}
          refreshing={loadingRepos}
          onRefresh={loadRepos}
          ListEmptyComponent={!loadingRepos ? <Text style={styles.label}>No local repos found.</Text> : null}
          renderItem={({ item }) => {
            const isDeleting = deletingRepo === item;
            return (
              <View style={styles.repoRow}>
                <Text style={styles.repoName} numberOfLines={1}>
                  {item}
                </Text>
                <Pressable
                  style={styles.deleteButton}
                  onPress={() => onDeleteRepo(item)}
                  disabled={!!deletingRepo}>
                  <Text style={styles.deleteButtonText}>{isDeleting ? 'Deleting...' : 'Delete'}</Text>
                </Pressable>
              </View>
            );
          }}
        />
      </View>
      <Pressable style={styles.button} onPress={onLogout} disabled={busy}>
        <Text style={styles.buttonText}>{busy ? 'Signing out...' : 'Sign out'}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 14, gap: 14 },
  header: { fontSize: 20, fontWeight: '700', color: '#f0f6fc' },
  card: {
    borderWidth: 1,
    borderColor: '#d0d7de',
    borderRadius: 10,
    padding: 12,
    gap: 6,
  },
  label: { color: '#8b949e' },
  value: { fontSize: 16, fontWeight: '600', color: '#f0f6fc' },
  repoRow: {
    borderWidth: 1,
    borderColor: '#30363d',
    borderRadius: 8,
    padding: 10,
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  repoName: { color: '#c9d1d9', flex: 1 },
  deleteButton: {
    backgroundColor: '#da3633',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  deleteButtonText: { color: '#fff', fontWeight: '700' },
  button: { backgroundColor: '#cf222e', paddingVertical: 12, borderRadius: 8, alignItems: 'center' },
  buttonText: { color: '#fff', fontWeight: '700' },
});

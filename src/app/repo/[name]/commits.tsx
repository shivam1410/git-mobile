import { router, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { getCommitLog } from '@/lib/git';

type CommitItem = Awaited<ReturnType<typeof getCommitLog>>[number];
type CommitLimit = 10 | 50 | 100 | 200 | 'all';
const LIMIT_OPTIONS: CommitLimit[] = [10, 50, 100, 200, 'all'];

export default function RepoCommitsScreen() {
  const { name } = useLocalSearchParams<{ name: string }>();
  const repoName = decodeURIComponent(name ?? '');
  const [commits, setCommits] = useState<CommitItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [limit, setLimit] = useState<CommitLimit>(50);
  const [limitMenuOpen, setLimitMenuOpen] = useState(false);

  const load = useCallback(async () => {
    if (!repoName) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const data = await getCommitLog(repoName, limit === 'all' ? undefined : limit);
      setCommits(data);
    } catch (error) {
      Alert.alert('Failed to load commits', String(error));
    } finally {
      setLoading(false);
    }
  }, [limit, repoName]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <View style={styles.container}>
      <View style={styles.limitRow}>
        <Text style={styles.limitLabel}>Commit limit</Text>
        <View style={styles.limitControlWrap}>
          <Pressable style={styles.limitSelector} onPress={() => setLimitMenuOpen((prev) => !prev)}>
            <Text style={styles.limitSelectorText}>{limit === 'all' ? 'All' : String(limit)}</Text>
            <Text style={styles.limitChevron}>{limitMenuOpen ? '▴' : '▾'}</Text>
          </Pressable>
          {limitMenuOpen ? (
            <View style={styles.limitMenu}>
              {LIMIT_OPTIONS.map((option) => {
                const selected = option === limit;
                return (
                  <Pressable
                    key={String(option)}
                    style={[styles.limitOption, selected && styles.limitOptionActive]}
                    onPress={() => {
                      setLimit(option);
                      setLimitMenuOpen(false);
                    }}>
                    <Text style={[styles.limitOptionText, selected && styles.limitOptionTextActive]}>
                      {option === 'all' ? 'All' : String(option)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
        </View>
      </View>
      <FlatList
        data={commits}
        keyExtractor={(item) => item.oid}
        refreshing={loading}
        onRefresh={load}
        ListEmptyComponent={!loading ? <Text style={styles.meta}>No commits found.</Text> : null}
        renderItem={({ item }) => (
          <Pressable
            style={styles.card}
            onPress={() =>
              router.push({
                pathname: '/repo/[name]/commit/[oid]',
                params: { name: repoName, oid: item.oid },
              })
            }>
            <Text style={styles.subject}>{item.commit.message.split('\n')[0]}</Text>
            <Text style={styles.meta}>{item.oid.slice(0, 7)}</Text>
            <Text style={styles.meta}>
              {item.commit.author.name} • {new Date(item.commit.author.timestamp * 1000).toLocaleString()}
            </Text>
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, paddingHorizontal: 14, paddingBottom: 14, paddingTop: 0 },
  limitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
    zIndex: 10,
  },
  limitControlWrap: {
    position: 'relative',
    alignItems: 'flex-end',
  },
  limitLabel: { color: '#c9d1d9', fontSize: 13, fontWeight: '600' },
  limitSelector: {
    minWidth: 90,
    borderWidth: 1,
    borderColor: '#30363d',
    borderRadius: 8,
    backgroundColor: '#161b22',
    paddingHorizontal: 10,
    paddingVertical: 7,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  limitSelectorText: { color: '#f0f6fc', fontWeight: '700' },
  limitChevron: { color: '#8b949e', fontSize: 12 },
  limitMenu: {
    position: 'absolute',
    top: 42,
    right: 0,
    width: 140,
    borderWidth: 1,
    borderColor: '#30363d',
    borderRadius: 8,
    backgroundColor: '#0d1117',
    padding: 6,
    gap: 6,
    zIndex: 20,
    elevation: 8,
  },
  limitOption: {
    borderWidth: 1,
    borderColor: '#30363d',
    borderRadius: 8,
    backgroundColor: '#161b22',
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  limitOptionActive: {
    backgroundColor: '#0969da',
    borderColor: '#0969da',
  },
  limitOptionText: { color: '#c9d1d9', fontWeight: '600' },
  limitOptionTextActive: { color: '#fff' },
  card: {
    borderWidth: 1,
    borderColor: '#d0d7de',
    borderRadius: 10,
    padding: 12,
    marginBottom: 10,
    gap: 4,
  },
  subject: { fontWeight: '700', color: '#f0f6fc' },
  meta: { color: '#8b949e', fontSize: 12 },
});

import { Stack, useLocalSearchParams } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { getCommitDiff, type CommitFileDiff } from '@/lib/git';

export default function CommitDiffScreen() {
  const { name, oid } = useLocalSearchParams<{ name: string; oid: string }>();
  const repoName = decodeURIComponent(name ?? '');
  const commitOid = String(oid ?? '');
  const [changes, setChanges] = useState<CommitFileDiff[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'line' | 'side'>('line');
  const [showWholeFile, setShowWholeFile] = useState(false);
  const shortOid = commitOid.slice(0, 7);

  useEffect(() => {
    (async () => {
      try {
        const data = await getCommitDiff(repoName, commitOid);
        setChanges(data);
      } finally {
        setLoading(false);
      }
    })();
  }, [commitOid, repoName]);

  if (loading) {
    return (
      <View style={styles.center}>
        <Stack.Screen options={{ title: `Commit ${shortOid}` }} />
        <ActivityIndicator />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ title: `Commit ${shortOid}` }} />
      <View style={styles.controlsRow}>
        <View style={styles.toggleRow}>
          <Pressable
            style={[styles.toggleButton, viewMode === 'line' && styles.toggleButtonActive]}
            onPress={() => setViewMode('line')}>
            <Text style={[styles.toggleButtonText, viewMode === 'line' && styles.toggleButtonTextActive]}>
              Line by line
            </Text>
          </Pressable>
          <Pressable
            style={[styles.toggleButton, viewMode === 'side' && styles.toggleButtonActive]}
            onPress={() => setViewMode('side')}>
            <Text style={[styles.toggleButtonText, viewMode === 'side' && styles.toggleButtonTextActive]}>
              Side by side
            </Text>
          </Pressable>
        </View>
        {viewMode === 'side' ? (
          <Pressable
            style={[styles.selectorButton, showWholeFile && styles.selectorButtonActive]}
            onPress={() => setShowWholeFile((prev) => !prev)}>
            <Text style={[styles.selectorText, showWholeFile && styles.selectorTextActive]}>Whole file</Text>
          </Pressable>
        ) : (
          <View />
        )}
      </View>
      <FlatList
        data={changes}
        keyExtractor={(item) => item.path}
        ListEmptyComponent={<Text style={styles.empty}>No file differences detected.</Text>}
        renderItem={({ item }) => (
          <View style={styles.card}>
            <Text style={styles.path}>{item.path}</Text>
            <Text style={styles.meta}>
              {item.status.toUpperCase()} • +{item.additions} / -{item.deletions}
            </Text>
            {viewMode === 'line' && item.removedPreview.length > 0 ? (
              <View style={[styles.diffBlock, styles.removedBlock]}>
                {item.removedPreview.map((line, index) => (
                  <Text key={`r-${item.path}-${index}`} style={styles.diffRemovedLine}>
                    - {line || ' '}
                  </Text>
                ))}
              </View>
            ) : null}
            {viewMode === 'line' && item.addedPreview.length > 0 ? (
              <View style={[styles.diffBlock, styles.addedBlock]}>
                {item.addedPreview.map((line, index) => (
                  <Text key={`a-${item.path}-${index}`} style={styles.diffAddedLine}>
                    + {line || ' '}
                  </Text>
                ))}
              </View>
            ) : null}
            {viewMode === 'side' ? (
              <View style={styles.sideBySideRow}>
                <View style={[styles.sideColumn, styles.removedBlock]}>
                  {showWholeFile ? (
                    <Text style={styles.fullFileText}>{item.beforeContent || '(empty)'}</Text>
                  ) : (
                    <>
                      {item.removedPreview.length === 0 ? (
                        <Text style={styles.sideEmpty}>(empty)</Text>
                      ) : (
                        item.removedPreview.map((line, index) => (
                          <Text key={`sr-${item.path}-${index}`} style={styles.diffRemovedLine}>
                            - {line || ' '}
                          </Text>
                        ))
                      )}
                    </>
                  )}
                </View>
                <View style={[styles.sideColumn, styles.addedBlock]}>
                  {showWholeFile ? (
                    <Text style={styles.fullFileText}>{item.afterContent || '(empty)'}</Text>
                  ) : (
                    <>
                      {item.addedPreview.length === 0 ? (
                        <Text style={styles.sideEmpty}>(empty)</Text>
                      ) : (
                        item.addedPreview.map((line, index) => (
                          <Text key={`sa-${item.path}-${index}`} style={styles.diffAddedLine}>
                            + {line || ' '}
                          </Text>
                        ))
                      )}
                    </>
                  )}
                </View>
              </View>
            ) : null}
          </View>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  container: { flex: 1, paddingHorizontal: 14, paddingBottom: 14, paddingTop: 0 },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  toggleRow: {
    flexDirection: 'row',
    borderWidth: 1,
    borderColor: '#30363d',
    borderRadius: 10,
    overflow: 'hidden',
    alignSelf: 'flex-start',
  },
  toggleButton: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    backgroundColor: '#161b22',
  },
  toggleButtonActive: {
    backgroundColor: '#30363d',
  },
  toggleButtonText: { color: '#8b949e', fontWeight: '600' },
  toggleButtonTextActive: { color: '#f0f6fc', fontWeight: '700' },
  selectorButton: {
    borderWidth: 1,
    borderColor: '#30363d',
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 10,
    backgroundColor: '#161b22',
  },
  selectorButtonActive: {
    borderColor: '#1f6feb',
    backgroundColor: '#0d1f35',
  },
  selectorText: { color: '#8b949e', fontWeight: '600' },
  selectorTextActive: { color: '#f0f6fc' },
  empty: { color: '#8b949e', marginTop: 8 },
  card: {
    borderWidth: 1,
    borderColor: '#d0d7de',
    borderRadius: 10,
    padding: 12,
    marginBottom: 10,
    gap: 4,
  },
  path: { color: '#f0f6fc', fontWeight: '700' },
  meta: { color: '#8b949e', fontSize: 12 },
  diffBlock: {
    marginTop: 6,
    borderWidth: 1,
    borderRadius: 8,
    padding: 8,
    gap: 4,
  },
  removedBlock: { borderColor: '#5f1d1d', backgroundColor: '#1f1315' },
  addedBlock: { borderColor: '#1f6f3f', backgroundColor: '#0f1f16' },
  diffRemovedLine: { color: '#ffb3ad', fontSize: 12 },
  diffAddedLine: { color: '#7ee787', fontSize: 12 },
  sideBySideRow: { flexDirection: 'row', gap: 8, marginTop: 8 },
  sideColumn: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#30363d',
    borderRadius: 8,
    padding: 8,
    gap: 4,
  },
  sideEmpty: { color: '#8b949e', fontSize: 12 },
  fullFileText: { color: '#c9d1d9', fontSize: 12 },
});

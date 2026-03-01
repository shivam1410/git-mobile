import Markdown from 'react-native-markdown-display';
import { Stack, useLocalSearchParams } from 'expo-router';
import React, { useEffect, useState } from 'react';
import {
  Alert,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  ToastAndroid,
  View,
} from 'react-native';

import { getWorkingFileChange, readTextFile, writeTextFile, type WorkingFileChange } from '@/lib/git';

export default function RepoFileScreen() {
  const { name, path, mode: requestedMode } = useLocalSearchParams<{
    name: string;
    path: string;
    mode?: string;
  }>();
  const repoName = decodeURIComponent(name ?? '');
  const relativePath = String(path ?? '');
  const fileName = relativePath.split('/').pop() || 'File';

  const [content, setContent] = useState('');
  const [draft, setDraft] = useState('');
  const [mode, setMode] = useState<'preview' | 'edit' | 'changes'>(
    requestedMode === 'changes' ? 'changes' : 'preview',
  );
  const [loading, setLoading] = useState(true);
  const [workingChange, setWorkingChange] = useState<WorkingFileChange | null>(null);

  async function refreshWorkingChange() {
    const change = await getWorkingFileChange(repoName, relativePath).catch(() => null);
    setWorkingChange(change);
  }

  useEffect(() => {
    (async () => {
      try {
        const loaded = await readTextFile(repoName, relativePath);
        setContent(loaded);
        setDraft(loaded);
        await refreshWorkingChange();
      } catch (error) {
        Alert.alert('Failed to read file', String(error));
      } finally {
        setLoading(false);
      }
    })();
  }, [relativePath, repoName]);

  useEffect(() => {
    if (requestedMode === 'changes') {
      setMode('changes');
    }
  }, [requestedMode]);

  function showBottomToast(message: string) {
    if (Platform.OS === 'android') {
      ToastAndroid.showWithGravity(message, ToastAndroid.SHORT, ToastAndroid.BOTTOM);
      return;
    }
    Alert.alert('Success', message);
  }

  async function onSave() {
    try {
      await writeTextFile(repoName, relativePath, draft);
      setContent(draft);
      await refreshWorkingChange();
      showBottomToast('File updated locally. Commit from the repo screen when ready.');
    } catch (error) {
      Alert.alert('Save failed', String(error));
    }
  }

  if (loading) {
    return (
      <View style={styles.container}>
        <Stack.Screen options={{ title: fileName }} />
        <Text style={styles.loadingText}>Loading...</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ title: fileName }} />
      <Text style={styles.path}>{relativePath}</Text>
      <View style={styles.row}>
        <View style={styles.modeSwitch}>
          {workingChange || mode === 'changes' ? (
            <Pressable
              style={[styles.modeButton, mode === 'changes' && styles.modeButtonActive]}
              onPress={() => setMode('changes')}>
              <Text style={[styles.modeText, mode === 'changes' && styles.modeTextActive]}>Changes</Text>
            </Pressable>
          ) : null}
          <Pressable
            style={[styles.modeButton, mode === 'preview' && styles.modeButtonActive]}
            onPress={() => setMode('preview')}>
            <Text style={[styles.modeText, mode === 'preview' && styles.modeTextActive]}>Preview</Text>
          </Pressable>
          <Pressable
            style={[styles.modeButton, mode === 'edit' && styles.modeButtonActive]}
            onPress={() => setMode('edit')}>
            <Text style={[styles.modeText, mode === 'edit' && styles.modeTextActive]}>Edit</Text>
          </Pressable>
        </View>
        <Pressable style={styles.saveButton} onPress={onSave}>
          <Text style={styles.saveText}>Save</Text>
        </Pressable>
      </View>
      {workingChange ? <Text style={styles.changeStatus}>Local status: {workingChange.status}</Text> : null}

      {mode === 'preview' ? (
        <ScrollView style={styles.preview}>
          <Markdown
            rules={{
              image: (node) => {
                const src = String(node.attributes?.src ?? '');
                const alt = String(node.attributes?.alt ?? 'Image');
                return (
                  <Pressable
                    key={node.key}
                    onPress={() => {
                      if (!src) return;
                      void Linking.openURL(src).catch(() => {
                        Alert.alert('Unable to open image link', src);
                      });
                    }}>
                    <Text style={styles.imageFallbackText}>
                      {alt}: {src || '(no image source)'}
                    </Text>
                  </Pressable>
                );
              },
            }}
            style={{
              body: { color: '#f0f6fc' },
              heading1: { color: '#f0f6fc' },
              heading2: { color: '#f0f6fc' },
              heading3: { color: '#f0f6fc' },
              heading4: { color: '#f0f6fc' },
              heading5: { color: '#f0f6fc' },
              heading6: { color: '#f0f6fc' },
              link: { color: '#58a6ff' },
              code_inline: { color: '#f0f6fc', backgroundColor: '#161b22' },
              code_block: { color: '#f0f6fc', backgroundColor: '#161b22' },
            }}>
            {content}
          </Markdown>
        </ScrollView>
      ) : mode === 'edit' ? (
        <TextInput
          multiline
          value={draft}
          onChangeText={setDraft}
          style={styles.editor}
          placeholder="Edit markdown content..."
          placeholderTextColor="#8b949e"
          autoCapitalize="none"
          autoCorrect={false}
        />
      ) : (
        <ScrollView style={styles.preview} contentContainerStyle={styles.diffContent}>
          {!workingChange ? (
            <Text style={styles.noChangeText}>No local changes.</Text>
          ) : (
            <>
              {workingChange.removedPreview.length > 0 ? (
                <View style={[styles.diffBlock, styles.removedBlock]}>
                  {workingChange.removedPreview.map((line, index) => (
                    <Text key={`r-${index}`} style={styles.diffRemovedLine}>
                      - {line || ' '}
                    </Text>
                  ))}
                </View>
              ) : null}
              {workingChange.addedPreview.length > 0 ? (
                <View style={[styles.diffBlock, styles.addedBlock]}>
                  {workingChange.addedPreview.map((line, index) => (
                    <Text key={`a-${index}`} style={styles.diffAddedLine}>
                      + {line || ' '}
                    </Text>
                  ))}
                </View>
              ) : null}
              {workingChange.addedPreview.length === 0 && workingChange.removedPreview.length === 0 ? (
                <Text style={styles.noChangeText}>No text diff preview available for this file.</Text>
              ) : null}
            </>
          )}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, paddingHorizontal: 14, paddingBottom: 14, paddingTop: 0, gap: 10 },
  loadingText: { color: '#f0f6fc' },
  path: { fontSize: 12, color: '#8b949e' },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  modeSwitch: {
    flexDirection: 'row',
    backgroundColor: '#161b22',
    borderWidth: 1,
    borderColor: '#30363d',
    borderRadius: 8,
    overflow: 'hidden',
  },
  modeButton: {
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  modeButtonActive: {
    backgroundColor: '#30363d',
  },
  modeText: { color: '#8b949e', fontWeight: '700' },
  modeTextActive: { color: '#f0f6fc' },
  changeStatus: { color: '#8b949e', fontSize: 12 },
  saveButton: { backgroundColor: '#1a7f37', borderRadius: 8, paddingVertical: 8, paddingHorizontal: 12 },
  saveText: { color: '#fff', fontWeight: '700' },
  preview: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#d0d7de',
    borderRadius: 8,
    padding: 10,
  },
  diffContent: { gap: 8 },
  diffBlock: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 8,
    gap: 4,
  },
  removedBlock: { borderColor: '#5f1d1d', backgroundColor: '#1f1315' },
  addedBlock: { borderColor: '#1f6f3f', backgroundColor: '#0f1f16' },
  diffRemovedLine: { color: '#ffb3ad', fontSize: 12 },
  diffAddedLine: { color: '#7ee787', fontSize: 12 },
  noChangeText: { color: '#8b949e', fontSize: 12 },
  imageFallbackText: { color: '#58a6ff', textDecorationLine: 'underline' },
  editor: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#d0d7de',
    borderRadius: 8,
    padding: 10,
    fontFamily: 'Courier',
    textAlignVertical: 'top',
    color: '#f0f6fc',
  },
});

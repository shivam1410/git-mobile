import { router } from 'expo-router';
import React, { useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAuth } from '@/context/auth-context';

export default function LoginScreen() {
  const insets = useSafeAreaInsets();
  const { signInWithToken } = useAuth();
  const [token, setToken] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit() {
    if (!token.trim()) {
      Alert.alert('Token required', 'Paste a GitHub Personal Access Token to continue.');
      return;
    }

    setSubmitting(true);
    try {
      await signInWithToken(token);
      router.replace('/(tabs)');
    } catch (error) {
      Alert.alert('Authentication failed', String(error));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        style={styles.keyboardAvoid}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 0 : insets.top}>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}>
          <View style={styles.container}>
            <View style={styles.headerSection}>
              <Text style={styles.screenTitle}>Sign in to GitHub</Text>
              <Text style={styles.title}>Git Mobile</Text>
              <Text style={styles.subtitle}>Sign in with a GitHub Personal Access Token</Text>
            </View>
            <View style={styles.formSection}>
            <TextInput
              value={token}
              onChangeText={setToken}
              placeholder="github_pat_..."
              placeholderTextColor="#8b949e"
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
              style={styles.input}
            />
            <Pressable style={styles.button} onPress={onSubmit} disabled={submitting}>
              <Text style={styles.buttonText}>{submitting ? 'Validating...' : 'Continue'}</Text>
            </Pressable>
            <Text style={styles.note}>
              Token scopes needed: `repo` for private repos, or public read/write for public repos.
            </Text>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  keyboardAvoid: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
  },
  container: {
    flexGrow: 1,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 24,
    justifyContent: 'space-between',
    gap: 16,
  },
  headerSection: {
    gap: 8,
  },
  formSection: {
    gap: 14,
  },
  screenTitle: {
    fontSize: 30,
    fontWeight: '800',
    color: '#f0f6fc',
  },
  title: {
    fontSize: 22,
    fontWeight: '700',
    color: '#f0f6fc',
  },
  subtitle: {
    fontSize: 15,
    color: '#c9d1d9',
  },
  input: {
    borderWidth: 1,
    borderColor: '#d0d7de',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 12,
    fontSize: 15,
    color: '#f0f6fc',
  },
  button: {
    backgroundColor: '#0969da',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  buttonText: {
    color: '#fff',
    fontWeight: '700',
  },
  note: {
    fontSize: 12,
    color: '#666',
  },
});

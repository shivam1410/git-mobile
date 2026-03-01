import { Stack } from 'expo-router';
import React from 'react';
import { SafeAreaView } from 'react-native-safe-area-context';

export default function RepoLayout() {
  return (
    <SafeAreaView style={{ flex: 1 }} edges={['top']}>
      <Stack
        screenOptions={{
          // headerShown: true,
          headerLargeTitle: false,
          contentStyle: { paddingTop: 0 },
        }}>
        <Stack.Screen name="index" options={{ title: 'Repository' }} />
        <Stack.Screen name="commits" options={{ title: 'Commits' }} />
        <Stack.Screen name="commit/[oid]" options={{ title: 'Commit' }} />
        <Stack.Screen name="file" options={{ title: 'File' }} />
      </Stack>
    </SafeAreaView>
  );
}
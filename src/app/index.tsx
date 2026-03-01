import { Redirect } from 'expo-router';
import React from 'react';

import { useAuth } from '@/context/auth-context';

export default function RootIndexScreen() {
  const { token } = useAuth();
  if (token) {
    return <Redirect href="/(tabs)/local" />;
  }
  return <Redirect href="/login" />;
}

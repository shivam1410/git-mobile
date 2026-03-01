import * as SecureStore from 'expo-secure-store';

const TOKEN_KEY = 'git_mobile_github_pat';

export async function saveToken(token: string) {
  await SecureStore.setItemAsync(TOKEN_KEY, token.trim());
}

export async function getToken() {
  return SecureStore.getItemAsync(TOKEN_KEY);
}

export async function clearToken() {
  await SecureStore.deleteItemAsync(TOKEN_KEY);
}

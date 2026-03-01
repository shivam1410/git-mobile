export type GitHubUser = {
  login: string;
  name: string | null;
  avatar_url: string;
};

export type GitHubRepo = {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  clone_url: string;
  default_branch: string;
};

const API_BASE = 'https://api.github.com';

async function apiRequest<T>(path: string, token: string): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });

  if (!res.ok) {
    const message = await res.text();
    throw new Error(`GitHub API error (${res.status}): ${message}`);
  }

  return res.json() as Promise<T>;
}

export function validateToken(token: string) {
  return apiRequest<GitHubUser>('/user', token);
}

export function fetchCurrentUser(token: string) {
  return apiRequest<GitHubUser>('/user', token);
}

export function fetchRepos(token: string) {
  return apiRequest<GitHubRepo[]>('/user/repos?sort=updated&per_page=100', token);
}

import * as FileSystem from 'expo-file-system/legacy';

const ROOT = `${FileSystem.documentDirectory}repos`;

export function repoRootDir() {
  return ROOT;
}

export function repoDir(repoName: string, folderName = 'default') {
  return `${ROOT}/${folderName}/${repoName}`;
}

export async function ensureRepoRootDir() {
  const info = await FileSystem.getInfoAsync(ROOT);
  if (!info.exists) {
    await FileSystem.makeDirectoryAsync(ROOT, { intermediates: true });
  }
}

export async function listLocalRepos() {
  await ensureRepoRootDir();
  const folders = await FileSystem.readDirectoryAsync(ROOT);
  const repos: string[] = [];

  for (const folder of folders) {
    const folderPath = `${ROOT}/${folder}`;
    const folderInfo = await FileSystem.getInfoAsync(folderPath);
    if (!folderInfo.exists || !folderInfo.isDirectory) {
      continue;
    }

    const entries = await FileSystem.readDirectoryAsync(folderPath);
    for (const entry of entries) {
      const repoPath = `${folderPath}/${entry}`;
      const repoInfo = await FileSystem.getInfoAsync(repoPath);
      if (repoInfo.exists && repoInfo.isDirectory) {
        repos.push(`${folder}/${entry}`);
      }
    }
  }

  return repos.sort((a, b) => a.localeCompare(b));
}

export async function listCloneFolders() {
  await ensureRepoRootDir();
  const entries = await FileSystem.readDirectoryAsync(ROOT);
  const folders: string[] = [];

  for (const entry of entries) {
    const info = await FileSystem.getInfoAsync(`${ROOT}/${entry}`);
    if (info.exists && info.isDirectory) {
      folders.push(entry);
    }
  }

  if (!folders.includes('default')) {
    folders.unshift('default');
  }

  return folders.sort((a, b) => a.localeCompare(b));
}

export async function ensureCloneFolder(folderName: string) {
  await ensureRepoRootDir();
  const folderPath = `${ROOT}/${folderName}`;
  const info = await FileSystem.getInfoAsync(folderPath);
  if (!info.exists) {
    await FileSystem.makeDirectoryAsync(folderPath, { intermediates: true });
  }
}

export async function deleteLocalRepo(repoKey: string) {
  const [first, ...rest] = repoKey.split('/');
  const folderName = rest.length > 0 ? first : 'default';
  const repoName = rest.length > 0 ? rest.join('/') : first;
  const targetPath = repoDir(repoName, folderName);
  await FileSystem.deleteAsync(targetPath, { idempotent: true });
}

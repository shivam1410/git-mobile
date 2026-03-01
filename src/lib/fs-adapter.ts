import { Buffer } from 'buffer';
import * as FileSystem from 'expo-file-system/legacy';

type FileData = string | Uint8Array;

type Stats = {
  size: number;
  mode: number;
  mtimeMs: number;
  ctimeMs: number;
  isFile: () => boolean;
  isDirectory: () => boolean;
  isSymbolicLink: () => boolean;
};

function normalizeDirPath(path: string) {
  return path.endsWith('/') ? path : `${path}/`;
}

function getParentDirectory(path: string) {
  const normalized = path.endsWith('/') ? path.slice(0, -1) : path;
  const lastSlash = normalized.lastIndexOf('/');
  if (lastSlash <= 0) {
    return normalized;
  }
  return normalized.slice(0, lastSlash);
}

function createNodeStyleError(
  code: string,
  syscall: string,
  path: string,
  message: string,
): Error & { code: string; errno?: number; syscall: string; path: string } {
  const error = new Error(message) as Error & {
    code: string;
    errno?: number;
    syscall: string;
    path: string;
  };
  error.code = code;
  error.syscall = syscall;
  error.path = path;
  return error;
}

type ExistingFileInfo = {
  isDirectory: boolean;
  size?: number;
  modificationTime?: number;
};

function buildStats(info: ExistingFileInfo): Stats {
  const modified = info.modificationTime ? info.modificationTime * 1000 : Date.now();
  const created = info.modificationTime ? info.modificationTime * 1000 : modified;
  const isDirectory = info.isDirectory;

  return {
    size: info.size ?? 0,
    mode: 0o644,
    mtimeMs: modified,
    ctimeMs: created,
    isFile: () => !isDirectory,
    isDirectory: () => isDirectory,
    isSymbolicLink: () => false,
  };
}

export const expoFsAdapter = {
  promises: {
    async mkdir(path: string, options?: { recursive?: boolean }) {
      await FileSystem.makeDirectoryAsync(path, {
        intermediates: options?.recursive ?? false,
      });
    },
    async readdir(path: string) {
      return FileSystem.readDirectoryAsync(normalizeDirPath(path));
    },
    async readFile(path: string, options?: { encoding?: string }) {
      if (!path) {
        throw createNodeStyleError('EINVAL', 'readFile', String(path), 'readFile path is required');
      }
      if (options?.encoding === 'utf8' || options?.encoding === 'utf-8') {
        return FileSystem.readAsStringAsync(path, {
          encoding: FileSystem.EncodingType.UTF8,
        });
      }

      const base64 = await FileSystem.readAsStringAsync(path, {
        encoding: FileSystem.EncodingType.Base64,
      });
      return Uint8Array.from(Buffer.from(base64, 'base64'));
    },
    async writeFile(path: string, data: FileData, options?: { encoding?: string }) {
      if (!path) {
        throw createNodeStyleError('EINVAL', 'writeFile', String(path), 'writeFile path is required');
      }

      // Ensure parent directories exist before writing nested files such as .git/config.
      const parentDir = getParentDirectory(path);
      await FileSystem.makeDirectoryAsync(parentDir, { intermediates: true });

      if (typeof data === 'string') {
        const encoding =
          options?.encoding === 'base64'
            ? FileSystem.EncodingType.Base64
            : FileSystem.EncodingType.UTF8;
        await FileSystem.writeAsStringAsync(path, data, { encoding });
        return;
      }

      const base64 = Buffer.from(data).toString('base64');
      await FileSystem.writeAsStringAsync(path, base64, {
        encoding: FileSystem.EncodingType.Base64,
      });
    },
    async stat(path: string) {
      const info = await FileSystem.getInfoAsync(path);
      if (!info.exists) {
        throw createNodeStyleError(
          'ENOENT',
          'stat',
          path,
          `ENOENT: no such file or directory, stat '${path}'`,
        );
      }
      return buildStats(info as ExistingFileInfo);
    },
    async lstat(path: string) {
      const info = await FileSystem.getInfoAsync(path);
      if (!info.exists) {
        throw createNodeStyleError(
          'ENOENT',
          'lstat',
          path,
          `ENOENT: no such file or directory, lstat '${path}'`,
        );
      }
      return buildStats(info as ExistingFileInfo);
    },
    async unlink(path: string) {
      await FileSystem.deleteAsync(path, { idempotent: true });
    },
    async rmdir(path: string) {
      await FileSystem.deleteAsync(normalizeDirPath(path), { idempotent: true });
    },
    async readlink(path: string) {
      throw createNodeStyleError(
        'ENOSYS',
        'readlink',
        path,
        `ENOSYS: symlinks are not supported in Expo FS (${path})`,
      );
    },
    async symlink(target: string, path: string) {
      throw createNodeStyleError(
        'ENOSYS',
        'symlink',
        path,
        `ENOSYS: symlinks are not supported in Expo FS (target=${target}, path=${path})`,
      );
    },
  },
};

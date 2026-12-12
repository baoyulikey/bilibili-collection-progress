/**
 * localStorage 读写。
 *
 * 单独一层是为了两件事：
 *   1. 隐私模式 / 禁用存储时会抛错，这里统一吞掉，上层不用到处 try/catch；
 *   2. 测试里要能换掉，不必真的去动 jsdom 的 storage。
 */

export interface KeyValueStore {
  read(key: string): string | null;
  write(key: string, value: string): void;
  remove(key: string): void;
}

/** 浏览器里的实现：任何异常都静默（写不进去不影响功能） */
export function createLocalStore(): KeyValueStore {
  let storage: Storage | null = null;

  try {
    storage = window.localStorage;
  } catch {
    storage = null;                     // 禁用存储的隐私模式
  }

  return {
    read(key) {
      try {
        return storage ? storage.getItem(key) : null;
      } catch {
        return null;
      }
    },
    write(key, value) {
      try {
        storage?.setItem(key, value);
      } catch {
        /* 配额满 / 无权限：不影响功能 */
      }
    },
    remove(key) {
      try {
        storage?.removeItem(key);
      } catch {
        /* 同上 */
      }
    }
  };
}

/** 读 JSON，坏数据一律当没有（可能是旧版本写的、也可能被手改过） */
export function readJson<T>(store: KeyValueStore, key: string, fallback: T): T {
  const raw = store.read(key);
  if (!raw) return fallback;

  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed === null || parsed === undefined ? fallback : (parsed as T);
  } catch {
    return fallback;
  }
}

export function writeJson(store: KeyValueStore, key: string, value: unknown): void {
  try {
    store.write(key, JSON.stringify(value));
  } catch {
    /* 循环引用之类：不写就是了 */
  }
}

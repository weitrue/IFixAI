// 把页面状态同步到地址栏查询参数，刷新后可以回到原来的位置。使用 replaceState，不会往浏览器历史里堆记录

export const readUrlParam = (name: string): string | null => new URLSearchParams(window.location.search).get(name);

// value 为 null 时删除该参数；其他参数保持不变
export const writeUrlParam = (name: string, value: string | null): void => {
  const url = new URL(window.location.href);
  if (value) {
    url.searchParams.set(name, value);
  } else {
    url.searchParams.delete(name);
  }
  if (url.toString() !== window.location.href) {
    window.history.replaceState({}, '', url.toString());
  }
};

// 读取参数，只接受白名单里的值
export const readUrlChoice = <T extends string>(name: string, allowed: readonly T[]): T | null => {
  const value = readUrlParam(name);
  return value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : null;
};

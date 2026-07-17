export function useTranslations(namespace?: string) {
  return (key: string) => (namespace ? `${namespace}.${key}` : key);
}

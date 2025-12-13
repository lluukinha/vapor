export {};

declare global {
  interface Window {
    electronAPI: {
      fetchText(url: string): Promise<string>;
    };
  }
}
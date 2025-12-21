import { ISession } from "../app/models/session.model";

export {};

declare global {
  interface Window {
    electronAPI: {
      fetchText(url: string): Promise<string>;
      saveSession(data: ISession): Promise<boolean>;
      loadSession(): Promise<ISession>;
      removeSession(): Promise<void>;
      quit(): void;
    };
  }
}
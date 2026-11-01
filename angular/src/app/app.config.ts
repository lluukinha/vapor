import { APP_INITIALIZER, ApplicationConfig, isDevMode, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, withHashLocation } from '@angular/router';

import { routes } from './app.routes';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { MAT_DIALOG_DEFAULT_OPTIONS, MatDialogConfig } from '@angular/material/dialog';
import { provideTransloco, TranslocoService } from '@jsverse/transloco';
import { TranslocoHttpLoader } from './transloco-loader';

const dialogDefaults: MatDialogConfig = {
  ... new MatDialogConfig(),
  panelClass: 'dark-dialog'
};

function initLanguage(transloco: TranslocoService) {
  return async () => {
    if (typeof window !== 'undefined' && (window as any).electronAPI) {
      const settings = await (window as any).electronAPI.getSettings();
      const lang = settings?.language;
      if (lang && lang !== transloco.getActiveLang()) {
        transloco.setActiveLang(lang);
      }
    }
  };
}

export const appConfig: ApplicationConfig = {
  providers: [
    provideHttpClient(withXhr()),
    provideBrowserGlobalErrorListeners(),
    // Electron loads index.html from disk. Hash routes keep reloads on that file.
    provideRouter(routes, withHashLocation()),
    { provide: MAT_DIALOG_DEFAULT_OPTIONS, useValue: dialogDefaults },
    provideTransloco({
      config: {
        availableLangs: ['en', 'pt-BR'],
        defaultLang: 'en',
        reRenderOnLangChange: true,
        prodMode: !isDevMode(),
      },
      loader: TranslocoHttpLoader,
    }),
    {
      provide: APP_INITIALIZER,
      useFactory: initLanguage,
      deps: [TranslocoService],
      multi: true,
    },
  ]
};

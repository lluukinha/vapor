import { Injectable } from '@angular/core';
import { Translation, TranslocoLoader } from '@jsverse/transloco';
import { Observable, of } from 'rxjs';

import en from '../../public/assets/i18n/en.json';
import ptBR from '../../public/assets/i18n/pt-BR.json';

const translations: Record<string, Translation> = {
  'en': en as Translation,
  'pt-BR': ptBR as Translation,
};

@Injectable({ providedIn: 'root' })
export class TranslocoHttpLoader implements TranslocoLoader {
  getTranslation(lang: string): Observable<Translation> {
    return of(translations[lang] ?? translations['en']);
  }
}

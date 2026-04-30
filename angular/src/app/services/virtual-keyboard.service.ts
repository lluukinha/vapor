import { Injectable } from '@angular/core';
import { BehaviorSubject, Subject } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class VirtualKeyboardService {
  readonly keyPressed$ = new Subject<string>();
  readonly visible$ = new BehaviorSubject<boolean>(false);

  show() { this.visible$.next(true); }
  hide() { this.visible$.next(false); }
}

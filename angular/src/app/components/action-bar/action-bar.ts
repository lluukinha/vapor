import { Component, ChangeDetectionStrategy } from '@angular/core';

@Component({
  standalone: true,
  selector: 'app-action-bar',
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './action-bar.html',
})
export class ActionBarComponent {}

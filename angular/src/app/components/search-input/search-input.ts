import { CommonModule } from "@angular/common";
import { AfterViewInit, ChangeDetectorRef, Component, ElementRef, EventEmitter, inject, Input, OnDestroy, OnInit, Output, ViewChild } from "@angular/core";
import { FormControl, FormsModule, ReactiveFormsModule } from "@angular/forms";
import { BehaviorSubject, Subject, takeUntil } from "rxjs";
import { GamepadService } from "../../services/gamepad.service";

@Component({
  standalone: true,
  selector: 'app-search-input',
  imports: [CommonModule, FormsModule, ReactiveFormsModule],
  templateUrl: './search-input.html',
  styleUrl: './search-input.scss',
})
export class SearchInputComponent implements OnInit, AfterViewInit, OnDestroy {
  @ViewChild('searchInput') searchInput!: ElementRef<HTMLInputElement>;

  @Output() close = new EventEmitter();
  @Output() search = new EventEmitter<string>();

  @Input() filter: string | null = null;

  private readonly _gamepad = inject(GamepadService);
  private readonly _cdr = inject(ChangeDetectorRef);

  private readonly _destroy$ = new Subject<void>();
  public searchControl = new FormControl<string>('');

  public isInputFocused: boolean = true;
  public canSubmit: boolean = true;

  private toggleFocus() {
    this.isInputFocused = !this.isInputFocused;
    if (this.isInputFocused) {
      this.searchInput.nativeElement.focus();
    } else {
      this.searchInput.nativeElement.blur();
    }
  }

  sendForm() {
    console.log('sendForm');
    this.search.emit(this.searchControl.value || '');
  }

  ngAfterViewInit(): void {
    this.searchInput.nativeElement.focus();
  }

  ngOnInit() {
    this.canSubmit = true;
    if (this.filter !== null) {
      this.searchControl.setValue(this.filter);
    }

    this._gamepad.buttonPressed$
      .pipe(takeUntil(this._destroy$))
      .subscribe(async button => {
        console.log('from button press');
        switch (button) {
          case 'cancel':
            this.close.emit();
          break;
          case 'down':
          case 'up':
            this.toggleFocus();
          break;
          case 'confirm': {
            if (this.isInputFocused) break;
            this.search.emit(this.searchControl.value!);
          }
          break;
          case 'start':
            this.search.emit(this.searchControl.value!);
          break;
        }

        this._cdr.detectChanges();
      });
  }

  ngOnDestroy(): void {
    this._destroy$.next();
    this._destroy$.complete();
  }

}
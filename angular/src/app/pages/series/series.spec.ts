import { ComponentFixture, TestBed } from '@angular/core/testing';

import { Vod } from './vod';

describe('Vod', () => {
  let component: Vod;
  let fixture: ComponentFixture<Vod>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Vod]
    })
    .compileComponents();

    fixture = TestBed.createComponent(Vod);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});

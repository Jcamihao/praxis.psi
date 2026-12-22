import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TOAST_DURATION_MS, ToastComponent } from './toast.component';

@Component({
  imports: [ToastComponent],
  template: `<app-toast message="Link copiado." (dismissed)="fechou = fechou + 1" />`,
})
class Host {
  fechou = 0;
}

describe('ToastComponent', () => {
  beforeEach(() => jasmine.clock().install());
  afterEach(() => jasmine.clock().uninstall());

  it('pilula preta, anunciada como status; some em 2,4 s', async () => {
    const f = TestBed.createComponent(Host);
    f.detectChanges();
    const t = f.nativeElement.querySelector('app-toast') as HTMLElement;
    expect(TOAST_DURATION_MS).toBe(2400);
    expect(t.getAttribute('role')).toBe('status');
    expect(t.textContent).toContain('Link copiado.');
    expect(getComputedStyle(t).backgroundColor).toBe('rgb(11, 11, 12)');
    expect(getComputedStyle(t).borderRadius).toBe('999px');
    jasmine.clock().tick(2399);
    expect(f.componentInstance.fechou).toBe(0);
    jasmine.clock().tick(1);
    expect(f.componentInstance.fechou).toBe(1);
  });

  it('nao dispara depois de destruido', () => {
    const f = TestBed.createComponent(Host);
    f.detectChanges();
    f.destroy();
    jasmine.clock().tick(5000);
    expect(f.componentInstance.fechou).toBe(0);
  });
});

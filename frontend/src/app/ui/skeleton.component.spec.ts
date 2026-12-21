import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SkeletonComponent } from './skeleton.component';

@Component({
  imports: [SkeletonComponent],
  template: `<app-skeleton width="70%" height="16px" /><app-skeleton soft />`,
})
class Host {}

describe('SkeletonComponent', () => {
  it('bloco cinza de raio 6, escondido do leitor de tela e sem animacao', async () => {
    const f = TestBed.createComponent(Host);
    await f.whenStable();
    const [a, b] = Array.from(f.nativeElement.querySelectorAll('app-skeleton')) as HTMLElement[];
    const s = getComputedStyle(a);
    expect(a.getAttribute('aria-hidden')).toBe('true');
    expect(a.style.width).toBe('70%');
    expect(s.borderRadius).toBe('6px');
    expect(s.backgroundColor).toBe('rgb(230, 230, 226)');
    expect(s.animationName).toBe('none');
    expect(getComputedStyle(b).backgroundColor).toBe('rgb(237, 237, 234)');
  });
});

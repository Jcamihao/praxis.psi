import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Menu } from 'lucide-angular';
import { IconButtonComponent } from './icon-button.component';

@Component({
  imports: [IconButtonComponent],
  template: `<button
    app-icon-button
    type="button"
    aria-label="Abrir menu"
    [icon]="icone"
    [tone]="tom()"
  ></button>`,
})
class Host {
  icone = Menu;
  tom = signal<'dark' | 'soft' | 'accent'>('dark');
}

describe('IconButtonComponent', () => {
  it('circulo de 44px (alvo de toque) com icone svg escondido do leitor de tela', async () => {
    const f = TestBed.createComponent(Host);
    await f.whenStable();
    const b = f.nativeElement.querySelector('button') as HTMLButtonElement;
    expect(b.getAttribute('aria-label')).toBe('Abrir menu');
    expect(b.style.width).toBe('44px');
    expect(getComputedStyle(b).borderRadius).toBe('50%');
    expect(b.querySelector('app-icon')?.getAttribute('aria-hidden')).toBe('true');
    const svg = b.querySelector('svg')!;
    expect(svg.getAttribute('stroke-width')).toBe('2');
    expect(svg.getAttribute('stroke-linecap')).toBe('round');
  });

  it('tons: dark preto, soft cinza claro, accent azul da marca com texto preto', async () => {
    const f = TestBed.createComponent(Host);
    await f.whenStable();
    const b = f.nativeElement.querySelector('button') as HTMLButtonElement;
    expect(getComputedStyle(b).backgroundColor).toBe('rgb(11, 11, 12)');
    f.componentInstance.tom.set('soft');
    await f.whenStable();
    expect(getComputedStyle(b).backgroundColor).toBe('rgb(237, 237, 234)');
    f.componentInstance.tom.set('accent');
    await f.whenStable();
    expect(getComputedStyle(b).backgroundColor).toBe('rgb(56, 182, 255)');
    expect(getComputedStyle(b).color).toBe('rgb(11, 11, 12)');
  });
});

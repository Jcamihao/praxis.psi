import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { StatusDotComponent, StatusShape } from './status-dot.component';

@Component({
  imports: [StatusDotComponent],
  template: `<app-status-dot [shape]="forma()">Concluido</app-status-dot>`,
})
class Host {
  forma = signal<StatusShape>('filled');
}

describe('StatusDotComponent', () => {
  const montar = async () => {
    const f = TestBed.createComponent(Host);
    await f.whenStable();
    const dot = f.nativeElement.querySelector('app-status-dot') as HTMLElement;
    return { f, dot, forma: dot.querySelector('.forma') as HTMLElement };
  };

  it('ponto de 9 px mais texto, pilula branca em negrito', async () => {
    const { dot, forma } = await montar();
    expect(dot.textContent?.trim()).toBe('Concluido');
    expect(getComputedStyle(forma).width).toBe('9px');
    expect(getComputedStyle(forma).height).toBe('9px');
    expect(getComputedStyle(forma).backgroundColor).toBe('rgb(11, 11, 12)');
    expect(getComputedStyle(dot).fontWeight).toBe('700');
    expect(getComputedStyle(dot).borderRadius).toBe('999px');
  });

  it('a forma muda com o sentido, nao so a cor', async () => {
    const { f, forma } = await montar();
    const estilo = async (s: StatusShape) => {
      f.componentInstance.forma.set(s);
      await f.whenStable();
      return getComputedStyle(forma);
    };
    expect((await estilo('ring')).borderStyle).toBe('solid');
    expect((await estilo('dashed')).borderStyle).toBe('dashed');
    expect((await estilo('accent')).backgroundColor).toBe('rgb(56, 182, 255)');
    expect((await estilo('square')).borderRadius).toBe('2px');
    expect((await estilo('square-outline')).borderTopWidth).toBe('2px');
    expect((await estilo('ring-bold')).borderRadius).toBe('50%');
    expect((await estilo('dash')).height).toBe('2px');
    expect((await estilo('muted')).backgroundColor).toBe('rgb(180, 180, 184)');
  });

  it('a forma e decorativa para o leitor de tela', async () => {
    const { forma } = await montar();
    expect(forma.getAttribute('aria-hidden')).toBe('true');
  });
});

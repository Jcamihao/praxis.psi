import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CardComponent } from './card.component';

@Component({
  imports: [CardComponent],
  template: `<app-card [interactive]="interativo()" [selected]="selecionado()" [dark]="escuro()"
    >Conteudo</app-card
  >`,
})
class Host {
  interativo = signal(false);
  selecionado = signal(false);
  escuro = signal(false);
}

describe('CardComponent', () => {
  const montar = async () => {
    const f = TestBed.createComponent(Host);
    await f.whenStable();
    return { f, card: f.nativeElement.querySelector('app-card') as HTMLElement };
  };

  it('branco, raio 20, sem sombra e sem borda', async () => {
    const { card } = await montar();
    const s = getComputedStyle(card);
    expect(s.backgroundColor).toBe('rgb(255, 255, 255)');
    expect(s.borderRadius).toBe('20px');
    expect(s.boxShadow).toBe('none');
    expect(s.borderTopWidth).toBe('0px');
  });

  it('selecionado ganha contorno interno de 2 px; escuro e preto com texto branco', async () => {
    const { f, card } = await montar();
    f.componentInstance.selecionado.set(true);
    f.componentInstance.escuro.set(true);
    await f.whenStable();
    expect(getComputedStyle(card).boxShadow).toContain('inset');
    expect(getComputedStyle(card).boxShadow).toContain('2px');
    expect(getComputedStyle(card).backgroundColor).toBe('rgb(11, 11, 12)');
    expect(getComputedStyle(card).color).toBe('rgb(255, 255, 255)');
  });
});

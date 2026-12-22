import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FilterBarComponent } from './filter-bar.component';

@Component({
  imports: [FilterBarComponent],
  template: `<app-filter-bar label="Filtrar" [options]="opcoes" [(value)]="atual" />`,
})
class HostComponent {
  readonly opcoes = [
    { valor: 'A', rotulo: 'Todos' },
    { valor: 'B', rotulo: 'Pendentes' },
  ] as const;
  readonly atual = signal<'A' | 'B'>('A');
}

describe('FilterBarComponent', () => {
  function montar() {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, botoes: () => Array.from(el.querySelectorAll('button')), el };
  }

  it('agrupa os filtros com nome acessivel e marca o ativo', () => {
    const { el, botoes } = montar();
    expect(el.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe('Filtrar');
    expect(botoes().map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
  });

  it('troca o filtro ativo ao clicar e avisa quem usa', () => {
    const { fixture, botoes } = montar();
    botoes()[1].click();
    fixture.detectChanges();
    expect(fixture.componentInstance.atual()).toBe('B');
    expect(botoes().map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
  });
});

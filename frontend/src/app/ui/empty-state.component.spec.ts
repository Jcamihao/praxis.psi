import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ButtonComponent } from './button.component';
import { EmptyStateComponent } from './empty-state.component';

@Component({
  imports: [EmptyStateComponent, ButtonComponent],
  template: `<app-empty-state message="Nenhum paciente ainda. Cadastre o primeiro.">
    <button app-button type="button">Novo paciente</button>
  </app-empty-state>`,
})
class Host {}

describe('EmptyStateComponent', () => {
  it('cartao branco de raio 20, uma frase grande e uma acao', async () => {
    const f = TestBed.createComponent(Host);
    await f.whenStable();
    const el = f.nativeElement.querySelector('app-empty-state') as HTMLElement;
    const frase = el.querySelector('.frase') as HTMLElement;
    expect(frase.textContent).toBe('Nenhum paciente ainda. Cadastre o primeiro.');
    expect(getComputedStyle(frase).fontWeight).toBe('900');
    expect(getComputedStyle(frase).fontSize).toBe('26px');
    expect(getComputedStyle(el).borderRadius).toBe('20px');
    expect(getComputedStyle(el).backgroundColor).toBe('rgb(255, 255, 255)');
    expect(el.querySelectorAll('button').length).toBe(1);
  });
});

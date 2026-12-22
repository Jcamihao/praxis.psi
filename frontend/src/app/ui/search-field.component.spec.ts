import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SearchFieldComponent } from './search-field.component';

@Component({
  imports: [SearchFieldComponent],
  template: `<app-search-field
    label="Buscar pacientes"
    placeholder="Nome ou ID"
    [(value)]="busca"
  />`,
})
class Host {
  busca = signal('');
}

describe('SearchFieldComponent', () => {
  it('pilula de 46 px com nome acessivel; digitar atualiza o valor', async () => {
    const f = TestBed.createComponent(Host);
    await f.whenStable();
    const host = f.nativeElement.querySelector('app-search-field') as HTMLElement;
    const input = host.querySelector('input') as HTMLInputElement;
    expect(getComputedStyle(host).height).toBe('46px');
    expect(getComputedStyle(host).borderRadius).toBe('999px');
    expect(input.getAttribute('aria-label')).toBe('Buscar pacientes');
    input.value = 'ana';
    input.dispatchEvent(new Event('input'));
    await f.whenStable();
    expect(f.componentInstance.busca()).toBe('ana');
  });
});

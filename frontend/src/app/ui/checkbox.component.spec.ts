import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CheckboxComponent } from './checkbox.component';

@Component({
  imports: [CheckboxComponent],
  template: `<app-checkbox [(checked)]="marcado">Li e concordo</app-checkbox>`,
})
class Host {
  marcado = signal(false);
}

describe('CheckboxComponent', () => {
  it('caixa de 22 px com nome vindo do texto; marcar mostra o check e fica preta', async () => {
    const f = TestBed.createComponent(Host);
    await f.whenStable();
    const el = f.nativeElement as HTMLElement;
    const botao = el.querySelector('button') as HTMLButtonElement;
    const caixa = el.querySelector('.caixa') as HTMLElement;
    expect(botao.getAttribute('role')).toBe('checkbox');
    expect(botao.textContent).toContain('Li e concordo');
    expect(getComputedStyle(caixa).width).toBe('22px');
    expect(getComputedStyle(caixa).borderRadius).toBe('5px');
    expect(caixa.querySelector('svg')).toBeNull();
    botao.click();
    await f.whenStable();
    expect(botao.getAttribute('aria-checked')).toBe('true');
    expect(caixa.querySelector('svg')).not.toBeNull();
    expect(getComputedStyle(caixa).backgroundColor).toBe('rgb(11, 11, 12)');
  });
});

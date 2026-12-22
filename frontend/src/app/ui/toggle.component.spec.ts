import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ToggleComponent } from './toggle.component';

@Component({
  imports: [ToggleComponent],
  template: `<app-toggle onLabel="Obrigatorio" offLabel="Opcional" [(checked)]="ligado" />`,
})
class Host {
  ligado = signal(false);
}

describe('ToggleComponent', () => {
  it('interruptor 46x28; o texto diz o estado e aria-checked acompanha', async () => {
    const f = TestBed.createComponent(Host);
    await f.whenStable();
    const el = f.nativeElement as HTMLElement;
    const botao = el.querySelector('button') as HTMLButtonElement;
    expect(botao.getAttribute('role')).toBe('switch');
    expect(getComputedStyle(botao).width).toBe('46px');
    expect(getComputedStyle(botao).height).toBe('28px');
    expect(el.textContent).toContain('Opcional');
    expect(botao.getAttribute('aria-checked')).toBe('false');
    botao.click();
    await f.whenStable();
    expect(f.componentInstance.ligado()).toBeTrue();
    expect(el.textContent).toContain('Obrigatorio');
    expect(botao.getAttribute('aria-checked')).toBe('true');
    expect(getComputedStyle(botao).backgroundColor).toBe('rgb(11, 11, 12)');
  });
});

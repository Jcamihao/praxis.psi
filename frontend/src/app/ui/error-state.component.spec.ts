import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ErrorStateComponent } from './error-state.component';

@Component({
  imports: [ErrorStateComponent],
  template: `<app-error-state
    message="Nao foi possivel carregar."
    (retry)="tentativas = tentativas + 1"
  />`,
})
class Host {
  tentativas = 0;
}

describe('ErrorStateComponent', () => {
  it('frase grande, anunciada, e botao "Tentar de novo" que emite retry', async () => {
    const f = TestBed.createComponent(Host);
    await f.whenStable();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('[role="alert"]')).not.toBeNull();
    expect(el.querySelector('.frase')?.textContent).toBe('Nao foi possivel carregar.');
    const botao = el.querySelector('button') as HTMLButtonElement;
    expect(botao.textContent?.trim()).toBe('Tentar de novo');
    botao.click();
    expect(f.componentInstance.tentativas).toBe(1);
  });
});

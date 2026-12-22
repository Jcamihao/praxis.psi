import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DialogComponent } from './dialog.component';

@Component({
  imports: [DialogComponent],
  template: `<app-dialog
    [open]="aberto()"
    title="Cancelar admissao"
    confirmLabel="Cancelar admissao"
    [destructive]="true"
    [confirmDisabled]="desativado()"
    [busy]="ocupado()"
    (confirmed)="confirmou = confirmou + 1"
    (cancelled)="cancelou = cancelou + 1"
    >Tem certeza? O link do candidato para de funcionar.</app-dialog
  >`,
})
class Host {
  aberto = signal(false);
  desativado = signal(false);
  ocupado = signal(false);
  confirmou = 0;
  cancelou = 0;
}

describe('DialogComponent', () => {
  const montar = async () => {
    const f = TestBed.createComponent(Host);
    await f.whenStable();
    return { f, caixa: f.nativeElement.querySelector('dialog') as HTMLDialogElement };
  };

  it('abre e fecha como dialogo modal nomeado pelo titulo, raio 24', async () => {
    const { f, caixa } = await montar();
    expect(caixa.open).toBeFalse();
    f.componentInstance.aberto.set(true);
    await f.whenStable();
    expect(caixa.open).toBeTrue();
    const titulo = f.nativeElement.querySelector('h2') as HTMLElement;
    expect(caixa.getAttribute('aria-labelledby')).toBe(titulo.id);
    expect(getComputedStyle(caixa).borderRadius).toBe('24px');
    f.componentInstance.aberto.set(false);
    await f.whenStable();
    expect(caixa.open).toBeFalse();
  });

  it('destrutivo: confirmar e botao escuro; Voltar, fechar e Esc cancelam', async () => {
    const { f, caixa } = await montar();
    f.componentInstance.aberto.set(true);
    await f.whenStable();
    const botoes = Array.from(
      f.nativeElement.querySelectorAll('footer button'),
    ) as HTMLButtonElement[];
    expect(botoes[0].textContent?.trim()).toBe('Voltar');
    expect(getComputedStyle(botoes[1]).backgroundColor).toBe('rgb(11, 11, 12)');
    botoes[1].click();
    expect(f.componentInstance.confirmou).toBe(1);
    botoes[0].click();
    (f.nativeElement.querySelector('.fechar') as HTMLButtonElement).click();
    caixa.dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(f.componentInstance.cancelou).toBe(3);
  });

  it('confirmDisabled desativa so o confirmar; busy mostra o carregando e desativa Voltar', async () => {
    const { f } = await montar();
    f.componentInstance.aberto.set(true);
    f.componentInstance.desativado.set(true);
    await f.whenStable();
    const [voltar, confirmar] = Array.from(
      f.nativeElement.querySelectorAll('footer button'),
    ) as HTMLButtonElement[];
    expect(confirmar.disabled).toBeTrue();
    expect(voltar.disabled).toBeFalse();
    f.componentInstance.desativado.set(false);
    f.componentInstance.ocupado.set(true);
    await f.whenStable();
    expect(confirmar.getAttribute('aria-busy')).toBe('true');
    expect(voltar.disabled).toBeTrue();
  });

  it('botao de fechar tem nome acessivel', async () => {
    const { f } = await montar();
    expect(f.nativeElement.querySelector('.fechar').getAttribute('aria-label')).toBe('Fechar');
  });
});

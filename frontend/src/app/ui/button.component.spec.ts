import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ButtonComponent, ButtonSize, ButtonVariant } from './button.component';

@Component({
  imports: [ButtonComponent],
  template: `<button
    app-button
    type="submit"
    [variant]="variant()"
    [size]="size()"
    [loading]="loading()"
    [full]="full()"
    [disabled]="off()"
  >
    Entrar
  </button>`,
})
class Host {
  variant = signal<ButtonVariant>('primary');
  size = signal<ButtonSize>(46);
  loading = signal(false);
  full = signal(false);
  off = signal(false);
}

@Component({
  imports: [ButtonComponent],
  template: `<a app-button href="/x">Ir</a>`,
})
class HostLink {}

describe('ButtonComponent', () => {
  it('serve tambem para link: pilula azul, texto preto, sem sublinhado', async () => {
    const f = TestBed.createComponent(HostLink);
    await f.whenStable();
    const a = f.nativeElement.querySelector('a') as HTMLAnchorElement;
    const s = getComputedStyle(a);
    expect(s.backgroundColor).toBe('rgb(56, 182, 255)');
    expect(s.color).toBe('rgb(11, 11, 12)');
    expect(s.textDecorationLine).toBe('none');
  });

  const montar = async () => {
    const f = TestBed.createComponent(Host);
    await f.whenStable();
    return { f, botao: f.nativeElement.querySelector('button') as HTMLButtonElement };
  };

  it('fica no button nativo: type, texto e disabled continuam do navegador', async () => {
    const { f, botao } = await montar();
    expect(botao.type).toBe('submit');
    expect(botao.textContent?.trim()).toBe('Entrar');
    f.componentInstance.off.set(true);
    await f.whenStable();
    expect(botao.disabled).toBeTrue();
  });

  it('primary e pilula azul, texto preto em negrito, 46 px', async () => {
    const { botao } = await montar();
    const s = getComputedStyle(botao);
    expect(botao.dataset['variant']).toBe('primary');
    expect(s.backgroundColor).toBe('rgb(56, 182, 255)');
    expect(s.color).toBe('rgb(11, 11, 12)');
    expect(s.fontWeight).toBe('700');
    expect(s.borderRadius).toBe('999px');
    expect(s.height).toBe('46px');
  });

  it('alturas do manual: 40, 46, 52 e 60', async () => {
    const { f, botao } = await montar();
    for (const h of [40, 46, 52, 60] as const) {
      f.componentInstance.size.set(h);
      await f.whenStable();
      expect(getComputedStyle(botao).height).toBe(h + 'px');
    }
  });

  it('secundario: transparente, contorno de 1 px e peso 500; escuro: preto com texto branco', async () => {
    const { f, botao } = await montar();
    f.componentInstance.variant.set('secondary');
    await f.whenStable();
    const s = getComputedStyle(botao);
    expect(s.backgroundColor).toBe('rgba(0, 0, 0, 0)');
    expect(s.fontWeight).toBe('500');
    expect(s.boxShadow).toContain('inset');
    f.componentInstance.variant.set('dark');
    await f.whenStable();
    expect(getComputedStyle(botao).backgroundColor).toBe('rgb(11, 11, 12)');
    expect(getComputedStyle(botao).color).toBe('rgb(255, 255, 255)');
  });

  it('link: sem fundo e sublinhado', async () => {
    const { f, botao } = await montar();
    f.componentInstance.variant.set('link');
    await f.whenStable();
    expect(getComputedStyle(botao).textDecorationLine).toBe('underline');
    expect(getComputedStyle(botao).backgroundColor).toBe('rgba(0, 0, 0, 0)');
  });

  it('carregando mostra o spinner e marca aria-busy; progress (nome antigo) faz o mesmo', async () => {
    const { f, botao } = await montar();
    f.componentInstance.loading.set(true);
    await f.whenStable();
    expect(botao.querySelector('.spinner')).not.toBeNull();
    expect(botao.getAttribute('aria-busy')).toBe('true');
    f.componentInstance.loading.set(false);
    f.componentInstance.variant.set('progress');
    await f.whenStable();
    expect(botao.getAttribute('aria-busy')).toBe('true');
  });

  it('desabilitado fica a 45% de opacidade, tambem pelo nome antigo disabled', async () => {
    const { f, botao } = await montar();
    f.componentInstance.off.set(true);
    await f.whenStable();
    expect(getComputedStyle(botao).opacity).toBe('0.45');
    f.componentInstance.off.set(false);
    f.componentInstance.variant.set('disabled');
    await f.whenStable();
    expect(getComputedStyle(botao).opacity).toBe('0.45');
  });

  it('full ocupa a largura toda', async () => {
    const { f, botao } = await montar();
    f.componentInstance.full.set(true);
    await f.whenStable();
    expect(botao.classList).toContain('full');
  });
});

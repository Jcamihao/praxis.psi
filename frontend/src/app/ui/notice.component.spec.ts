import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NoticeComponent, NoticeTone } from './notice.component';

@Component({
  imports: [NoticeComponent],
  template: `<app-notice [tone]="tom()">Aviso de teste.</app-notice>`,
})
class Host {
  tom = signal<NoticeTone>('info');
}

describe('NoticeComponent', () => {
  const montar = async (tom: NoticeTone) => {
    const f = TestBed.createComponent(Host);
    f.componentInstance.tom.set(tom);
    await f.whenStable();
    return f.nativeElement.querySelector('app-notice') as HTMLElement;
  };

  it('informativo: branco, raio 16, negrito, com icone', async () => {
    const n = await montar('info');
    const s = getComputedStyle(n);
    expect(s.backgroundColor).toBe('rgb(255, 255, 255)');
    expect(s.borderRadius).toBe('16px');
    expect(s.fontWeight).toBe('700');
    expect(n.querySelector('svg')).not.toBeNull();
  });

  it('serio: preto com texto branco e icone azul', async () => {
    const n = await montar('serious');
    expect(getComputedStyle(n).backgroundColor).toBe('rgb(11, 11, 12)');
    expect(getComputedStyle(n).color).toBe('rgb(255, 255, 255)');
    expect(getComputedStyle(n.querySelector('app-icon')!).color).toBe('rgb(56, 182, 255)');
  });

  it('erro e rosa e sucesso e azul pastel, ambos anunciados', async () => {
    const erro = await montar('error');
    expect(getComputedStyle(erro).backgroundColor).toBe('rgb(247, 205, 234)');
    expect(erro.getAttribute('role')).toBe('alert');
    const ok = await montar('success');
    expect(getComputedStyle(ok).backgroundColor).toBe('rgb(195, 210, 240)');
    expect(ok.getAttribute('role')).toBe('status');
  });
});

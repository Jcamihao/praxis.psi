import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FieldComponent } from './field.component';

@Component({
  imports: [FieldComponent],
  template: `<app-field label="CPF" controlId="cpf" [error]="erro()">
    <input id="cpf" [attr.aria-invalid]="erro() ? 'true' : null" />
  </app-field>`,
})
class Host {
  erro = signal<string | undefined>(undefined);
}

describe('FieldComponent', () => {
  const montar = async () => {
    const f = TestBed.createComponent(Host);
    await f.whenStable();
    return f;
  };

  it('rotulo em negrito ligado ao controle; campo de 52 px, raio 12', async () => {
    const f = await montar();
    const rotulo = f.nativeElement.querySelector('label') as HTMLLabelElement;
    const campo = f.nativeElement.querySelector('input') as HTMLInputElement;
    expect(rotulo.htmlFor).toBe('cpf');
    expect(getComputedStyle(rotulo).fontWeight).toBe('700');
    expect(getComputedStyle(campo).height).toBe('52px');
    expect(getComputedStyle(campo).borderRadius).toBe('12px');
  });

  it('erro: mensagem em negrito com icone, anunciada, sem vermelho, contorno de 2 px', async () => {
    const f = await montar();
    f.componentInstance.erro.set('CPF invalido. Confira os numeros.');
    await f.whenStable();
    const msg = f.nativeElement.querySelector('.campo-erro') as HTMLElement;
    expect(msg.getAttribute('role')).toBe('alert');
    expect(msg.querySelector('svg')).not.toBeNull();
    expect(getComputedStyle(msg).fontWeight).toBe('700');
    expect(getComputedStyle(msg).color).toBe('rgb(11, 11, 12)');
    expect(getComputedStyle(f.nativeElement.querySelector('input')).boxShadow).toContain('2px');
  });
});

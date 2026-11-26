import { errorMessage } from '../../shared/lib/format';
import { useState, type FormEvent } from 'react';
import { Brand, Button, Field } from '../../shared/ui/index';
import { useWorkspace } from '../../entities/workspace/index';

export function LoginPage() {
  const { login, session } = useWorkspace();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const input = { id: String(form.get('id') ?? ''), password: String(form.get('password') ?? '') };
    setBusy(true);
    setError('');
    try {
      await login(input);
    } catch (problem) {
      setError(errorMessage(problem));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main id="main" className="login">
      <section className="login-form">
        <Brand />
        <h1>Войти в пространство</h1>
        <p className="muted">Используйте логин и пароль, которые выдала команда.</p>
        <form className="form-fields" method="post" aria-busy={busy} onSubmit={submit}>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <Field
            name="id"
            label="Логин"
            autoComplete="username"
            defaultValue={session?.demo ? 'andrey' : ''}
          />
          <Field
            name="password"
            type="password"
            label="Пароль"
            autoComplete="current-password"
            defaultValue={session?.demo ? 'demo-andrey-2026' : ''}
          />
          <Button type="submit" variant="primary" busy={busy}>
            Войти в пространство
          </Button>
          {session?.demo && <p className="info">Демо — данные для входа за Андрея уже заполнены.</p>}
        </form>
      </section>
    </main>
  );
}

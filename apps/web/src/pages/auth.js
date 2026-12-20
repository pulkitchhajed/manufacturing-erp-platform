import { api, setToken, reloadBootstrap } from '../api.js';
import { openModal, closeModal, toast } from '../components/ui.js';

export function renderLogin(container, onSuccess) {
  container.innerHTML = `
    <div class="login-wrap">
      <div class="pn login-card g">
        <div>
          <h1>Manufacturing ERP</h1>
          <p class="mu sm" style="margin-top:4px">Email + password sign-in · Multi-entity · Self-service password reset</p>
        </div>
        <div><label>Email</label><input id="lg-email" placeholder="you@company.in" autocomplete="email" /></div>
        <div><label>Password</label><input id="lg-pass" type="password" placeholder="Enter your password" autocomplete="current-password" /></div>
        <button class="btn p" id="lg-submit">Sign in</button>
        <div class="row between">
          <button class="btn sm" id="lg-forgot">Forgot password?</button>
          <button class="btn sm" id="lg-reset">Have a reset token?</button>
        </div>
        <p class="sm mu" style="border-top:1px solid var(--line);padding-top:10px">
          Setting up a new company? First create your owner login in the <a href="http://localhost:4100" style="color:var(--pri);font-weight:600">Platform Admin Console (localhost:4100)</a>.
        </p>
      </div>
    </div>`;

  container.querySelector('#lg-submit').onclick = async () => {
    try {
      const res = await api('/api/auth/login', {
        method: 'POST',
        body: { email: container.querySelector('#lg-email').value, password: container.querySelector('#lg-pass').value },
      });
      setToken(res.token);
      await reloadBootstrap();
      onSuccess();
    } catch (e) { toast(e.message, true); }
  };

  container.querySelector('#lg-forgot').onclick = async () => {
    try {
      const res = await api('/api/auth/forgot-password', { method: 'POST', body: { email: container.querySelector('#lg-email').value } });
      toast(res.message + (res.devResetToken ? ` · Dev token: ${res.devResetToken}` : ''));
    } catch (e) { toast(e.message, true); }
  };

  container.querySelector('#lg-reset').onclick = () => {
    openModal('Reset Password', `
      <div><label>Reset Token (from email)</label><input id="rs-tok" /></div>
      <div><label>New Password (8+ chars)</label><input id="rs-pwd" type="password" /></div>
      <button class="btn p" id="rs-go">Reset Password</button>`, (m) => {
      m.querySelector('#rs-go').onclick = async () => {
        try {
          await api('/api/auth/reset-password', {
            method: 'POST',
            body: { resetToken: m.querySelector('#rs-tok').value.trim(), newPassword: m.querySelector('#rs-pwd').value },
          });
          toast('Password updated! Please sign in.');
          closeModal();
        } catch (e) { toast(e.message, true); }
      };
    });
  };
}

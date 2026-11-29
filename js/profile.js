/**
 * Student Profile Controller (student/profile.html)
 * ------------------------------------------------------------
 * - Built-in SVG Avatar Gallery (zero external dependencies)
 * - Custom Photo Upload as Display Picture (resized via canvas for LocalStorage)
 * - Personal Details Form (optional fields: phone, DOB, gender, institution, location, bio)
 * - Password Change Form
 */
(function (global) {
  'use strict';

  const { KEYS, getData, saveData, logActivity } = global.StorageManager;
  const {
    requireStudentAuth,
    renderPortalShell,
    renderAvatarHtml,
    escapeHtml,
    formatDate,
    showToast
  } = global.AuthUI;

  function makeSvgAvatar(bg1, bg2, accent, hair, skin, style) {
    const hairPaths = {
      short: `<path d="M26 42c0-15 11-24 24-24s24 9 24 24c-4-7-11-10-24-10s-20 3-24 10z" fill="${hair}"/>`,
      wave: `<path d="M24 46c0-18 11-28 26-28s26 10 26 28c-3-10-10-14-18-13-7 1-14-3-20-1-7 2-11 7-14 14z" fill="${hair}"/>`,
      bun: `<circle cx="50" cy="17" r="9" fill="${hair}"/><path d="M26 44c0-16 11-25 24-25s24 9 24 25c-5-8-13-11-24-11s-19 3-24 11z" fill="${hair}"/>`,
      curl: `<path d="M23 47c-2-17 10-30 27-30s29 13 27 30c-4-9-11-14-27-14s-23 5-27 14z" fill="${hair}"/>`
    };

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <defs>
        <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${bg1}"/>
          <stop offset="100%" stop-color="${bg2}"/>
        </linearGradient>
      </defs>
      <rect width="100" height="100" rx="50" fill="url(#g)"/>
      <path d="M18 96c3-18 16-27 32-27s29 9 32 27z" fill="${accent}"/>
      <circle cx="50" cy="46" r="20" fill="${skin}"/>
      ${hairPaths[style] || hairPaths.short}
      <circle cx="43" cy="47" r="2.2" fill="#1e293b"/>
      <circle cx="57" cy="47" r="2.2" fill="#1e293b"/>
      <path d="M44 55c2.2 2.5 9.8 2.5 12 0" stroke="#1e293b" stroke-width="2.2" stroke-linecap="round" fill="none"/>
    </svg>`;

    return 'data:image/svg+xml;base64,' + btoa(svg);
  }

  const AVATAR_PRESETS = [
    { id: 'av-1', label: 'Indigo Scholar', src: makeSvgAvatar('#4f46e5', '#0ea5e9', '#1e1b4b', '#0f172a', '#fde68a', 'short') },
    { id: 'av-2', label: 'Emerald Analyst', src: makeSvgAvatar('#059669', '#14b8a6', '#064e3b', '#3b2f2f', '#fed7aa', 'bun') },
    { id: 'av-3', label: 'Violet Creator', src: makeSvgAvatar('#7c3aed', '#ec4899', '#3b0764', '#1e293b', '#f5d0a9', 'wave') },
    { id: 'av-4', label: 'Sky Researcher', src: makeSvgAvatar('#0284c7', '#6366f1', '#0c4a6e', '#78350f', '#fde68a', 'curl') },
    { id: 'av-5', label: 'Amber Strategist', src: makeSvgAvatar('#d97706', '#f43f5e', '#451a03', '#18181b', '#e2a77f', 'short') },
    { id: 'av-6', label: 'Teal Engineer', src: makeSvgAvatar('#0f766e', '#3b82f6', '#134e4a', '#451a03', '#fcd5b5', 'wave') },
    { id: 'av-7', label: 'Crimson Mentor', src: makeSvgAvatar('#be123c', '#6366f1', '#4c0519', '#09090b', '#f3c6a5', 'bun') },
    { id: 'av-8', label: 'Slate Architect', src: makeSvgAvatar('#334155', '#4f46e5', '#0f172a', '#27272a', '#d69e72', 'curl') }
  ];

  async function updateUserRecord(userId, patch) {
    const users = getData(KEYS.USERS, []);
    const idx = users.findIndex((u) => u.id === userId);
    const base = idx !== -1 ? users[idx] : (global.AuthUI.getStudentSession() || { id: userId });
    const nextUser = { ...base, ...patch, updatedAt: new Date().toISOString() };

    if (idx !== -1) users[idx] = nextUser;
    else users.unshift(nextUser);
    saveData(KEYS.USERS, users);

    if (typeof global.StorageManager.getSupabaseClient === 'function') {
      try {
        const sb = await global.StorageManager.getSupabaseClient();
        if (sb && sb.auth) {
          const profPatch = {};
          if (patch.fullName !== undefined) profPatch.full_name = patch.fullName;
          if (patch.avatar !== undefined) profPatch.avatar_data = patch.avatar;
          if (patch.phone !== undefined) profPatch.phone = patch.phone;
          if (patch.dob !== undefined) profPatch.dob = patch.dob;
          if (patch.gender !== undefined) profPatch.gender = patch.gender;
          if (patch.institution !== undefined) profPatch.institution = patch.institution;
          if (patch.location !== undefined) profPatch.location = patch.location;
          if (patch.bio !== undefined) profPatch.bio = patch.bio;

          if (Object.keys(profPatch).length > 0) {
            await sb.from('profiles').update(profPatch).eq('id', userId);
          }
        }
      } catch (err) {
        console.error('Failed to sync profile update to Supabase:', err);
      }
    }

    if (typeof global.AuthUI.setStudentSession === 'function') {
      global.AuthUI.setStudentSession(nextUser);
    }
    return nextUser;
  }

  function resizeImageToDataUrl(file, maxDim = 256) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Failed to read selected image file.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Invalid image file.'));
        img.onload = () => {
          const canvas = document.createElement('canvas');
          let w = img.width;
          let h = img.height;
          if (w > h) {
            if (w > maxDim) {
              h = Math.round((h * maxDim) / w);
              w = maxDim;
            }
          } else if (h > maxDim) {
            w = Math.round((w * maxDim) / h);
            h = maxDim;
          }
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL('image/jpeg', 0.85));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function renderProfileUI(student) {
    const enrollments = getData(KEYS.ENROLLMENTS, []).filter((e) => e.userId === student.id);
    const results = getData(KEYS.RESULTS, []).filter((r) => r.userId === student.id);
    const avgPct = results.length
      ? (results.reduce((s, r) => s + Number(r.percentage || 0), 0) / results.length).toFixed(1)
      : '0.0';

    document.getElementById('profile-avatar-preview').innerHTML = renderAvatarHtml(student, 'w-24 h-24', 'text-2xl');
    document.getElementById('profile-header-name').textContent = student.fullName;
    document.getElementById('profile-header-email').textContent = student.email;
    document.getElementById('profile-header-id').textContent = student.id;
    document.getElementById('profile-joined-date').textContent = formatDate(student.registrationDate);
    document.getElementById('profile-stat-enrolled').textContent = enrollments.length;
    document.getElementById('profile-stat-completed').textContent = results.length;
    document.getElementById('profile-stat-avg').textContent = `${avgPct}%`;

    // Render Avatar Presets
    const grid = document.getElementById('avatar-presets-grid');
    grid.innerHTML = AVATAR_PRESETS.map((av) => {
      const active = student.avatar === av.src;
      return `
        <button type="button" data-avatar-src="${av.src}" title="${escapeHtml(av.label)}" class="p-1.5 rounded-2xl border-2 transition flex flex-col items-center gap-1 ${
          active
            ? 'border-indigo-600 bg-indigo-50/70 dark:bg-indigo-500/15 ring-2 ring-indigo-500/30'
            : 'border-slate-200 dark:border-slate-800 hover:border-indigo-400'
        }">
          <img src="${av.src}" alt="${escapeHtml(av.label)}" class="w-12 h-12 rounded-full" />
        </button>
      `;
    }).join('');

    // Populate Personal Details Form
    document.getElementById('prof-full-name').value = student.fullName || '';
    document.getElementById('prof-email').value = student.email || '';
    document.getElementById('prof-department').value = student.department || '';
    document.getElementById('prof-phone').value = student.phone || '';
    document.getElementById('prof-dob').value = student.dob || '';
    document.getElementById('prof-gender').value = student.gender || '';
    document.getElementById('prof-institution').value = student.institution || '';
    document.getElementById('prof-location').value = student.location || '';
    document.getElementById('prof-bio').value = student.bio || '';
  }

  function init() {
    let student = requireStudentAuth('login.html');
    if (!student) return;

    const refreshAll = () => {
      renderPortalShell({
        role: 'student',
        activePage: 'profile',
        pageTitle: 'My Profile',
        pageSubtitle: 'Manage your display picture, personal details, and account security',
        basePrefix: '../'
      });
      // Re-wire Enroll via Code link on profile page to redirect to dashboard#enroll
      document.querySelector('[data-nav-action="openEnroll"]')?.addEventListener('click', (e) => {
        e.preventDefault();
        window.location.href = 'dashboard.html#enroll';
      });
      renderProfileUI(student);
    };

    refreshAll();

    // Select Built-in Avatar
    document.getElementById('avatar-presets-grid')?.addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-avatar-src]');
      if (!btn) return;
      const updated = await updateUserRecord(student.id, { avatar: btn.getAttribute('data-avatar-src') });
      if (updated) {
        student = updated;
        showToast('Display avatar updated!', 'success');
        refreshAll();
      }
    });

    // Upload Custom Photo as DP
    const photoInput = document.getElementById('input-upload-dp');
    document.getElementById('btn-upload-dp')?.addEventListener('click', () => photoInput?.click());
    photoInput?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        showToast('Please select a valid image file (PNG, JPG, WebP).', 'error');
        return;
      }
      try {
        const dataUrl = await resizeImageToDataUrl(file, 256);
        const updated = await updateUserRecord(student.id, { avatar: dataUrl });
        if (updated) {
          student = updated;
          showToast('Profile photo uploaded as DP!', 'success');
          refreshAll();
        }
      } catch (err) {
        showToast(err.message || 'Could not process image.', 'error');
      } finally {
        photoInput.value = '';
      }
    });

    // Remove DP (reset to initials)
    document.getElementById('btn-remove-dp')?.addEventListener('click', async () => {
      const updated = await updateUserRecord(student.id, { avatar: '' });
      if (updated) {
        student = updated;
        showToast('Display picture removed.', 'info');
        refreshAll();
      }
    });

    // Save Personal Details (only permitted student fields; email & department stay admin-controlled)
    document.getElementById('profile-details-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fullName = document.getElementById('prof-full-name').value.trim();

      if (!fullName || fullName.length < 2) {
        showToast('Please enter a valid full name.', 'error');
        return;
      }

      const updated = await updateUserRecord(student.id, {
        fullName,
        phone: document.getElementById('prof-phone').value.trim(),
        dob: document.getElementById('prof-dob').value,
        gender: document.getElementById('prof-gender').value,
        institution: document.getElementById('prof-institution').value.trim(),
        location: document.getElementById('prof-location').value.trim(),
        bio: document.getElementById('prof-bio').value.trim()
      });

      if (updated) {
        student = updated;
        logActivity('user', `${student.fullName} updated their profile details`, student.fullName);
        showToast('Profile details saved!', 'success');
        refreshAll();
      }
    });

    // Change Password via Supabase Auth
    document.getElementById('profile-password-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const currentPass = document.getElementById('prof-current-pass').value;
      const newPass = document.getElementById('prof-new-pass').value;
      const confirmPass = document.getElementById('prof-confirm-pass').value;

      if (!newPass || newPass.length < 6) {
        showToast('New password must be at least 6 characters.', 'error');
        return;
      }
      if (newPass !== confirmPass) {
        showToast('New password and confirmation do not match.', 'error');
        return;
      }

      try {
        const sb = await global.StorageManager.getSupabaseClient();
        if (sb && sb.auth) {
          if (student.registrationMethod !== 'Google') {
            const { error: verifyErr } = await sb.auth.signInWithPassword({
              email: student.email,
              password: currentPass
            });
            if (verifyErr) {
              showToast('Current password is incorrect.', 'error');
              return;
            }
          }
          const { error: updErr } = await sb.auth.updateUser({ password: newPass });
          if (updErr) {
            showToast(updErr.message || 'Failed to update password.', 'error');
            return;
          }
          document.getElementById('profile-password-form').reset();
          showToast('Password updated successfully!', 'success');
          return;
        }
      } catch (err) {
        showToast(err.message || 'Unable to update password.', 'error');
      }
    });
  }

  global.StorageManager.onReady(init);
})(window);

/**
 * MAASHE EvalX Application Configuration
 * ------------------------------------------------------------
 * Static Frontend Configuration (GitHub Pages Compatible).
 * All data is stored locally in browser LocalStorage / sessionStorage.
 */
(function (global) {
  'use strict';

  const CONFIG = {
    APP_NAME: 'MAASHE EvalX',
    APP_TAGLINE: 'Smart MCQ Assessment Management Platform',
    VERSION: '2.0.0',

    // Centralized LocalStorage Keys
    STORAGE_KEYS: {
      USERS: 'mcq_users',
      ADMIN: 'mcq_admin',
      ASSESSMENTS: 'mcq_assessments',
      QUESTIONS: 'mcq_questions',
      ENROLLMENTS: 'mcq_enrollments',
      RESULTS: 'mcq_results',
      EXAM_SESSIONS: 'mcq_exam_sessions',
      RETAKE_REQUESTS: 'mcq_retake_requests',
      SETTINGS: 'mcq_settings'
    },

    // Firebase Firestore Configuration for Multi-Device Cloud Sync on GitHub Pages.
    FIREBASE_CONFIG: {
      apiKey: 'AIzaSyCyrRo1cNL5YCIAW0UeDh2MT_JzLNAiC4E',
      authDomain: 'maashe-evalx.firebaseapp.com',
      projectId: 'maashe-evalx',
      storageBucket: 'maashe-evalx.firebasestorage.app',
      messagingSenderId: '814212626892',
      appId: '1:814212626892:web:9b7361110ac9063eb90569',
      measurementId: 'G-FZ4TPFX180'
    },

    // Supabase (PostgreSQL Free Tier) Configuration — Primary or Automatic Fallback if Firebase fails/hits quota.
    // Paste your Project URL and Publishable / anon public key from Supabase -> Project Settings -> API Keys.
    SUPABASE_CONFIG: {
      url: 'https://yizuxiatmundhqzkprub.supabase.co',
      anonKey: 'sb_publishable_2Cx4e1pS9ywfWdxcqJVvOA_YM_qVcRJ'
    },

    // 'auto' = try Firebase first and automatically fall back to Supabase if Firebase fails;
    // 'supabase' = use Supabase PostgreSQL directly; 'firebase' = Firebase only.
    CLOUD_MODE: 'supabase',

    // SessionStorage Keys
    SESSION_KEYS: {
      ADMIN_SESSION: 'mcq_admin_session',
      STUDENT_SESSION: 'mcq_student_session'
    },

    // Motivational Quotes based on Percentage Score
    MOTIVATIONAL_QUOTES: [
      {
        min: 90,
        max: 100,
        tier: 'Outstanding',
        quote: 'Outstanding! Your dedication and hard work have brought excellent results. Keep aiming higher!'
      },
      {
        min: 80,
        max: 89.99,
        tier: 'Excellent',
        quote: 'Excellent performance! Keep learning and challenging yourself!'
      },
      {
        min: 70,
        max: 79.99,
        tier: 'Great Job',
        quote: 'Great job! You are building a strong foundation. Keep pushing forward!'
      },
      {
        min: 60,
        max: 69.99,
        tier: 'Good Effort',
        quote: 'Good effort! Every step forward is progress. Keep improving!'
      },
      {
        min: 40,
        max: 59.99,
        tier: 'Keep Going',
        quote: "Don't give up! Every mistake is an opportunity to learn."
      },
      {
        min: 0,
        max: 39.99,
        tier: 'Never Quit',
        quote: 'Every expert was once a beginner. Learn from this experience, believe in yourself, and try again!'
      }
    ]
  };

  // Configure Tailwind CSS if loaded via CDN
  if (global.tailwind) {
    global.tailwind.config = {
      darkMode: 'class',
      theme: {
        extend: {
          colors: {
            navy: {
              800: '#172554',
              900: '#0f172a',
              950: '#090e1a'
            }
          }
        }
      }
    };
  }

  global.APP_CONFIG = CONFIG;
})(window);

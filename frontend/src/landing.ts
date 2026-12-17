// Landing page entry: self-hosted fonts only, no third-party requests.
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-sans/700.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';

const landingCopy = {
  en: {
    title: 'CoDataForge | Collaborative dataset workspace',
    description: 'CoDataForge is a self-hosted workspace for collaboratively authoring and reviewing fine-tuning conversations. Projects and datasets are stored on your server.',
    open: 'Open CoDataForge', source: 'View source', eyebrow: 'Collaborative fine-tuning data',
    headline: 'Create and review<br /><span class="accent">training conversations</span>.',
    intro: 'CoDataForge is a self-hosted workspace for teams to create and review fine-tuning conversations. Projects and datasets are stored on your server. Work together with role-based access, version history and server-side exports.',
    note: 'Self-hosted · server-backed projects · MIT licensed',
    featureServerTitle: 'Server-backed projects', featureServerBody: 'Projects, conversations and their saved versions live on your server and are available to authorized collaborators.',
    featureReviewTitle: 'Manual authoring and review', featureReviewBody: 'Create conversations, edit structured messages, review versions and track draft, review and ready status.',
    featureTypesTitle: 'Training data types', featureTypesBody: 'Build SFT, DPO, KTO and RL datasets, then choose a supported server export format for your workflow.',
    featureKeysTitle: 'Your AI provider keys', featureKeysBody: 'AI generation runs in your browser using your provider key. Generated conversations are saved to the project server when you create them.',
    stepCreate: 'Create', stepCreateBody: 'Start a shared project', stepReview: 'Review', stepReviewBody: 'Edit and verify conversations', stepExport: 'Export', stepExportBody: 'Create a server-side snapshot',
    cta: 'Build your next dataset together.', footer: 'CoDataForge. MIT licensed and self-hosted.',
  },
  ru: {
    title: 'CoDataForge | Совместная работа с датасетами',
    description: 'CoDataForge это самостоятельный сервер для совместного создания и проверки диалогов для файнтюнинга. Проекты и датасеты хранятся на вашем сервере.',
    open: 'Открыть CoDataForge', source: 'Исходный код', eyebrow: 'Совместная подготовка данных',
    headline: 'Создавайте и проверяйте<br /><span class="accent">диалоги для обучения</span>.',
    intro: 'CoDataForge это серверное рабочее пространство для совместного создания и проверки диалогов для файнтюнинга. Проекты и датасеты хранятся на вашем сервере. Работайте вместе с разграничением доступа, историей версий и серверным экспортом.',
    note: 'Самостоятельное размещение · данные на вашем сервере · лицензия MIT',
    featureServerTitle: 'Проекты на сервере', featureServerBody: 'Проекты, диалоги и сохранённые версии хранятся на вашем сервере и доступны участникам с нужными правами.',
    featureReviewTitle: 'Ручное создание и проверка', featureReviewBody: 'Создавайте диалоги, редактируйте структурированные сообщения, проверяйте версии и отслеживайте статусы черновика, проверки и готовности.',
    featureTypesTitle: 'Типы обучающих данных', featureTypesBody: 'Создавайте датасеты SFT, DPO, KTO и RL и выбирайте поддерживаемый серверный формат экспорта.',
    featureKeysTitle: 'Ключи провайдеров ИИ', featureKeysBody: 'Генерация ИИ выполняется в браузере с вашим ключом провайдера. Созданные диалоги сохраняются на сервере проекта.',
    stepCreate: 'Создайте', stepCreateBody: 'Начните общий проект', stepReview: 'Проверьте', stepReviewBody: 'Отредактируйте и проверьте диалоги', stepExport: 'Экспортируйте', stepExportBody: 'Создайте серверный снимок',
    cta: 'Создайте следующий датасет вместе.', footer: 'CoDataForge. Лицензия MIT, самостоятельное размещение.',
  },
} as const;

const savedLocale = typeof localStorage === 'undefined' ? null : localStorage.getItem('codataforge.locale');
const locale = savedLocale === 'ru' || savedLocale === 'en'
  ? savedLocale
  : navigator.language.toLowerCase().startsWith('ru') ? 'ru' : 'en';
const copy = landingCopy[locale];
document.documentElement.lang = locale;
document.title = copy.title;
const description = document.querySelector<HTMLMetaElement>('meta[name="description"]');
if (description) description.content = copy.description;
document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((element) => {
  const key = element.dataset.i18n as keyof typeof copy | undefined;
  if (!key || !(key in copy)) return;
  if (key === 'headline') element.innerHTML = copy[key];
  else element.textContent = copy[key];
});

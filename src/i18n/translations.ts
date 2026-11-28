export type Language = 'en' | 'es';

export interface TranslationDict {
  // Navigation & App Header
  tabMortgages: string;
  tabPermits: string;
  tabDisclaimer: string;
  btnShare: string;
  btnShareCopied: string;
  btnShareTooltip: string;
  btnAddCorrect: string;
  btnAddCorrectTooltip: string;
  adminLogin: string;
  adminLogout: string;

  // Helpful instructions & hints
  searchPermitPlaceholder: string;
  searchHintPermit: string;

  // Filters & Controls
  sortBy: string;
  sortNameAsc: string;
  sortNameDesc: string;
  clearFilters: string;

  // Actions & Buttons
  clauseCopied: string;
  visitPortal: string;
  suggestCorrection: string;
  editRecord: string;
  deleteRecord: string;

  // Clause & Contact Channels
  clauseCardTitle: string;
  copyFullClause: string;
  contactChannelsTitle: string;
  phone: string;
  fax: string;
  onlinePortal: string;
  noPortal: string;
  internalNotes: string;

  // Policy Email
  emailSubject: string;
  copySubject: string;

  // Languages & Share Toast
  languageSwitch: string;
  linkCopiedTitle: string;
  linkCopiedDesc: string;
}

export const translations: Record<Language, TranslationDict> = {
  en: {
    tabMortgages: 'Mortgagee Clauses',
    tabPermits: 'FL Property Records',
    tabDisclaimer: 'Legal Disclaimer',
    btnShare: 'Share',
    btnShareCopied: 'Link Copied!',
    btnShareTooltip: 'Copy direct shareable link for this view and selected record',
    btnAddCorrect: 'Add or Correct Info',
    btnAddCorrectTooltip: 'Submit new information or suggest a correction to Directory Admin',
    adminLogin: 'Admin Login',
    adminLogout: 'Logout Admin',

    searchPermitPlaceholder: 'Search Florida ZIP code, city, county, or municipality...',
    searchHintPermit: 'Tip: Enter a 5-digit Florida ZIP code to view County Property Appraiser, Permit Office & Wind Exposure.',

    sortBy: 'Sort by',
    sortNameAsc: 'Name (A to Z)',
    sortNameDesc: 'Name (Z to A)',
    clearFilters: 'Clear All Filters',

    clauseCopied: 'Clause Copied!',
    visitPortal: 'Online Portal',
    suggestCorrection: 'Suggest Correction',
    editRecord: 'Edit Record',
    deleteRecord: 'Delete Record',

    clauseCardTitle: 'Standard Mortgagee / Loss Payee Clause',
    copyFullClause: 'Copy Full Clause',
    contactChannelsTitle: 'Servicing & Contact Channels',
    phone: 'Phone / Toll-Free',
    fax: 'FAX Number',
    onlinePortal: 'Online Document Portal',
    noPortal: 'No online upload portal on file',
    internalNotes: 'Servicing Instructions & Operational Notes',

    emailSubject: 'Subject Line',
    copySubject: 'Copy Subject',

    languageSwitch: 'Language / Idioma',
    linkCopiedTitle: 'Share Link Copied',
    linkCopiedDesc: 'Direct URL to this tab and record has been copied to your clipboard.'
  },

  es: {
    tabMortgages: 'Cláusulas de Hipoteca',
    tabPermits: 'Registros de Propiedad FL',
    tabDisclaimer: 'Aviso Legal',
    btnShare: 'Compartir',
    btnShareCopied: '¡Enlace Copiado!',
    btnShareTooltip: 'Copiar enlace directo compartible para esta vista y registro seleccionado',
    btnAddCorrect: 'Agregar o Corregir',
    btnAddCorrectTooltip: 'Enviar nueva información o sugerir una corrección al Administrador',
    adminLogin: 'Iniciar Sesión',
    adminLogout: 'Cerrar Sesión',

    searchPermitPlaceholder: 'Buscar código postal de Florida, ciudad, condado o municipio...',
    searchHintPermit: 'Consejo: Ingrese un código postal de 5 dígitos de Florida para ver Tasador del Condado, Oficina de Permisos y Exposición al Viento.',

    sortBy: 'Ordenar por',
    sortNameAsc: 'Nombre (A a Z)',
    sortNameDesc: 'Nombre (Z a A)',
    clearFilters: 'Limpiar Filtros',

    clauseCopied: '¡Cláusula Copiada!',
    visitPortal: 'Portal en Línea',
    suggestCorrection: 'Sugerir Corrección',
    editRecord: 'Editar Registro',
    deleteRecord: 'Eliminar Registro',

    clauseCardTitle: 'Cláusula Estándar de Acreedor Hipotecario / Beneficiario de Pérdida',
    copyFullClause: 'Copiar Cláusula Completa',
    contactChannelsTitle: 'Canales de Contacto y Servicio',
    phone: 'Teléfono / Línea Gratuita',
    fax: 'Número de FAX',
    onlinePortal: 'Portal de Documentos en Línea',
    noPortal: 'No hay portal de carga en línea registrado',
    internalNotes: 'Instrucciones de Servicio y Notas Operativas',

    emailSubject: 'Línea de Asunto',
    copySubject: 'Copiar Asunto',

    languageSwitch: 'Idioma / Language',
    linkCopiedTitle: 'Enlace Compartible Copiado',
    linkCopiedDesc: 'El enlace directo a esta pestaña y registro se ha copiado a su portapapeles.'
  }
};


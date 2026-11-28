import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  X,
  Building2,
  MapPin,
  CheckCircle2,
  AlertCircle,
  Clock,
  Sparkles,
  Phone,
  Printer,
  Globe,
  Mail,
  FileText,
  ArrowRight,
  PlusCircle,
  Edit3
} from 'lucide-react';
import { MortgageRecord } from '../types/mortgage';
import { FloridaZipRecord } from '../types/permits';
import {
  MissingMortgageField,
  PendingChangeRequest,
  PendingEntityType,
  PendingChangeAction
} from '../types/pendingChange';
import {
  isMissingValue,
  normalizePhoneOrFax,
  normalizePortalUrl,
  computeRecordDiffs,
  mapMissingFieldToRecordKey,
  getPermitDisplayName
} from '../utils/missingData';
import { getRecordId } from '../utils/formatters';
import { getPermitRecordId, formatZipCode } from '../utils/permitFormatters';
import { fetchPendingChanges, submitPendingChange, fetchPublicTurnstileSiteKey } from '../utils/api';
import { validateProposedRecordSafety } from '../utils/profanityFilter';
import { useLanguage } from '../context/LanguageContext';

export type SubmissionType =
  | 'new_mortgagee'
  | 'update_mortgagee'
  | 'new_permit'
  | 'update_permit'
  | 'broken_link';

interface FeedbackModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialType?: SubmissionType;
  initialEntityName?: string;
  initialDetails?: string;
  initialRecordId?: string;
  initialMortgageRecord?: MortgageRecord | null;
  initialPermitRecord?: FloridaZipRecord | null;
  initialTargetField?: MissingMortgageField;
  onSubmitted?: (request: PendingChangeRequest) => void;
  onToast: (title: string, desc?: string, type?: 'success' | 'info' | 'error') => void;
}

const QUICK_CLAUSE_CHIPS = [
  'ISAOA / ATIMA',
  'Its Successors and/or Assigns, As Their Interests May Appear',
  'ISAOA',
  'Loss Payee'
];

function cleanInitialField(val: string | null | undefined): string {
  if (isMissingValue(val)) return '';
  return String(val || '').trim();
}

export function FeedbackModal({
  isOpen,
  onClose,
  initialType = 'update_mortgagee',
  initialEntityName = '',
  initialRecordId = '',
  initialMortgageRecord = null,
  initialPermitRecord = null,
  initialTargetField,
  onSubmitted,
  onToast
}: FeedbackModalProps) {
  const { isSpanish } = useLanguage();

  // Entity Type & Action Mode
  const [entityType, setEntityType] = useState<PendingEntityType>('mortgage');
  const [actionMode, setActionMode] = useState<PendingChangeAction>('update');
  const [activeTargetField, setActiveTargetField] = useState<MissingMortgageField | undefined>(
    initialTargetField
  );

  // Mortgage Form State
  const [mForm, setMForm] = useState({
    Name: '',
    Name2: '',
    Address: '',
    City: '',
    State: 'FL',
    ZIP: '',
    Telephone: '',
    Telephone2: '',
    FAX: '',
    email: '',
    Online: '',
    Notes: ''
  });

  // Permit Form State
  const [pForm, setPForm] = useState({
    City: '',
    County: '',
    zip: '',
    State: 'FL',
    Terrain: 'B',
    PAlink: '',
    PermitByCounty: '',
    PermitByCity: ''
  });

  // Optional submitter / verification source & Turnstile
  const [submitterName, setSubmitterName] = useState('');
  const [sourceReference, setSourceReference] = useState('');
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileError, setTurnstileError] = useState<string | null>(null);
  const [turnstileRetryCount, setTurnstileRetryCount] = useState(0);
  const turnstileContainerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);

  // Load Cloudflare Turnstile script
  useEffect(() => {
    if (!document.getElementById('cloudflare-turnstile-script')) {
      const script = document.createElement('script');
      script.id = 'cloudflare-turnstile-script';
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
  }, []);

  // Render Turnstile widget when modal opens
  useEffect(() => {
    if (!isOpen) {
      setTurnstileToken(null);
      setTurnstileError(null);
      return;
    }

    let cancelled = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    setTurnstileToken(null);
    setTurnstileError(null);

    const mountWidget = async () => {
      const runtimeSiteKey = await fetchPublicTurnstileSiteKey();
      if (cancelled) return;

      const resolvedSiteKey =
        runtimeSiteKey ||
        (import.meta.env.DEV ? '1x00000000000000000000AA' : '');

      if (!resolvedSiteKey) {
        setTurnstileError(
          isSpanish
            ? 'La verificación no está configurada todavía. Intente más tarde.'
            : 'Verification is not configured yet. Please try again later.'
        );
        return;
      }

      const tryRender = (): boolean => {
        const w = window as any;
        if (!w.turnstile || !turnstileContainerRef.current) return false;
        try {
          if (widgetIdRef.current) {
            w.turnstile.remove(widgetIdRef.current);
            widgetIdRef.current = null;
          }
          widgetIdRef.current = w.turnstile.render(turnstileContainerRef.current, {
            sitekey: resolvedSiteKey,
            callback: (token: string) => {
              setTurnstileToken(token);
              setTurnstileError(null);
            },
            'expired-callback': () => {
              setTurnstileToken(null);
            },
            'error-callback': () => {
              setTurnstileToken(null);
              setTurnstileError(
                isSpanish
                  ? 'Error al cargar la verificación. Intente nuevamente.'
                  : 'Verification failed to load. Please retry.'
              );
            }
          });
          return true;
        } catch {
          setTurnstileToken(null);
          setTurnstileError(
            isSpanish
              ? 'No se pudo inicializar la verificación. Intente nuevamente.'
              : 'Could not initialize verification check. Please retry.'
          );
          return true;
        }
      };

      if (tryRender()) return;

      let attempts = 0;
      pollTimer = setInterval(() => {
        if (cancelled) {
          if (pollTimer) clearInterval(pollTimer);
          return;
        }
        attempts++;
        if (tryRender()) {
          if (pollTimer) clearInterval(pollTimer);
        } else if (attempts >= 25) {
          if (pollTimer) clearInterval(pollTimer);
          setTurnstileError(
            isSpanish
              ? 'No se pudo cargar la verificación. Desactive bloqueadores o reintente.'
              : 'Unable to load the verification widget. Check your connection or retry.'
          );
        }
      }, 200);
    };

    mountWidget();

    return () => {
      cancelled = true;
      if (pollTimer) clearInterval(pollTimer);
      const w = window as any;
      if (w.turnstile && widgetIdRef.current) {
        try {
          w.turnstile.remove(widgetIdRef.current);
        } catch {
          // ignore cleanup error
        }
        widgetIdRef.current = null;
      }
    };
  }, [isOpen, turnstileRetryCount, isSpanish]);

  // Pending duplicate detection & submission state
  const [existingPendingForRecord, setExistingPendingForRecord] = useState<PendingChangeRequest[]>(
    []
  );
  const [isCheckingPending, setIsCheckingPending] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submittedRequest, setSubmittedRequest] = useState<PendingChangeRequest | null>(null);

  // Refs for auto-focusing targeted missing field
  const phoneInputRef = useRef<HTMLInputElement>(null);
  const faxInputRef = useRef<HTMLInputElement>(null);
  const portalInputRef = useRef<HTMLInputElement>(null);
  const emailInputRef = useRef<HTMLInputElement>(null);
  const clauseInputRef = useRef<HTMLInputElement>(null);
  const addressInputRef = useRef<HTMLInputElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  const resolvedRecordId = useMemo(() => {
    if (actionMode === 'create') return '';
    if (initialRecordId) return initialRecordId;
    if (entityType === 'mortgage' && initialMortgageRecord) {
      return getRecordId(initialMortgageRecord);
    }
    if (entityType === 'permit' && initialPermitRecord) {
      return getPermitRecordId(initialPermitRecord);
    }
    return '';
  }, [actionMode, initialRecordId, entityType, initialMortgageRecord, initialPermitRecord]);

  // Initialize form whenever modal opens
  useEffect(() => {
    if (!isOpen) return;

    setSubmittedRequest(null);
    setSubmitError(null);
    setIsSubmitting(false);
    setTurnstileToken(null);
    setSubmitterName('');
    setSourceReference('');
    setActiveTargetField(initialTargetField);

    if (initialPermitRecord || initialType === 'new_permit' || initialType === 'update_permit' || initialType === 'broken_link') {
      setEntityType('permit');
      const isUpdate = Boolean(initialPermitRecord || initialRecordId) && initialType !== 'new_permit';
      setActionMode(isUpdate ? 'update' : 'create');

      if (initialPermitRecord && isUpdate) {
        setPForm({
          City: cleanInitialField(initialPermitRecord.City),
          County: cleanInitialField(initialPermitRecord.County),
          zip: formatZipCode(initialPermitRecord.zip || ''),
          State: cleanInitialField(initialPermitRecord.State) || 'FL',
          Terrain: cleanInitialField(initialPermitRecord.Terrain) || 'B',
          PAlink: cleanInitialField(initialPermitRecord.PAlink),
          PermitByCounty: cleanInitialField(initialPermitRecord.PermitByCounty),
          PermitByCity: cleanInitialField(initialPermitRecord.PermitByCity)
        });
      } else {
        setPForm({
          City: cleanInitialField(initialEntityName),
          County: '',
          zip: '',
          State: 'FL',
          Terrain: 'B',
          PAlink: '',
          PermitByCounty: '',
          PermitByCity: ''
        });
      }
    } else {
      setEntityType('mortgage');
      const isUpdate = Boolean(initialMortgageRecord || initialRecordId) && initialType !== 'new_mortgagee';
      setActionMode(isUpdate ? 'update' : 'create');

      if (initialMortgageRecord && isUpdate) {
        setMForm({
          Name: cleanInitialField(initialMortgageRecord.Name),
          Name2: cleanInitialField(initialMortgageRecord.Name2),
          Address: cleanInitialField(initialMortgageRecord.Address),
          City: cleanInitialField(initialMortgageRecord.City),
          State: cleanInitialField(initialMortgageRecord.State) || 'FL',
          ZIP: cleanInitialField(initialMortgageRecord.ZIP),
          Telephone: cleanInitialField(initialMortgageRecord.Telephone),
          Telephone2: cleanInitialField(initialMortgageRecord.Telephone2),
          FAX: cleanInitialField(initialMortgageRecord.FAX),
          email: cleanInitialField(initialMortgageRecord.email),
          Online: cleanInitialField(initialMortgageRecord.Online),
          Notes: cleanInitialField(initialMortgageRecord.Notes)
        });
      } else {
        setMForm({
          Name: cleanInitialField(initialEntityName),
          Name2: '',
          Address: '',
          City: '',
          State: 'FL',
          ZIP: '',
          Telephone: '',
          Telephone2: '',
          FAX: '',
          email: '',
          Online: '',
          Notes: ''
        });
      }
    }
  }, [
    isOpen,
    initialType,
    initialEntityName,
    initialRecordId,
    initialMortgageRecord,
    initialPermitRecord,
    initialTargetField
  ]);

  // Auto-focus the targeted missing field when modal opens
  useEffect(() => {
    if (!isOpen || submittedRequest) return;
    const timer = setTimeout(() => {
      if (entityType === 'mortgage') {
        if (activeTargetField === 'phone') phoneInputRef.current?.focus();
        else if (activeTargetField === 'fax') faxInputRef.current?.focus();
        else if (activeTargetField === 'portal') portalInputRef.current?.focus();
        else if (activeTargetField === 'email') emailInputRef.current?.focus();
        else if (activeTargetField === 'clause') clauseInputRef.current?.focus();
        else if (activeTargetField === 'address') addressInputRef.current?.focus();
        else if (actionMode === 'create') nameInputRef.current?.focus();
      }
    }, 60);
    return () => clearTimeout(timer);
  }, [isOpen, entityType, activeTargetField, actionMode, submittedRequest]);

  // Check MongoDB for existing pending change requests on this record
  useEffect(() => {
    if (!isOpen || !resolvedRecordId || actionMode !== 'update') {
      setExistingPendingForRecord([]);
      return;
    }
    let cancelled = false;
    setIsCheckingPending(true);
    fetchPendingChanges({ recordId: resolvedRecordId, status: 'pending' })
      .then((items) => {
        if (!cancelled) {
          setExistingPendingForRecord(items);
        }
      })
      .finally(() => {
        if (!cancelled) setIsCheckingPending(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, resolvedRecordId, actionMode]);

  // Current baseline record for live diff calculation
  const baselineRecord = useMemo(() => {
    if (actionMode === 'create') return null;
    if (entityType === 'mortgage') return (initialMortgageRecord as Record<string, any>) || null;
    return (initialPermitRecord as Record<string, any>) || null;
  }, [actionMode, entityType, initialMortgageRecord, initialPermitRecord]);

  // Normalized proposed values & live diff calculation
  const normalizedProposed = useMemo(() => {
    if (entityType === 'mortgage') {
      return {
        Name: mForm.Name.trim(),
        Name2: mForm.Name2.trim() || null,
        Address: mForm.Address.trim() || null,
        City: mForm.City.trim() || null,
        State: mForm.State.trim().toUpperCase() || null,
        ZIP: mForm.ZIP.trim() || null,
        Telephone: mForm.Telephone.trim() ? normalizePhoneOrFax(mForm.Telephone) : null,
        Telephone2: mForm.Telephone2.trim() ? normalizePhoneOrFax(mForm.Telephone2) : null,
        FAX: mForm.FAX.trim() ? normalizePhoneOrFax(mForm.FAX) : null,
        email: mForm.email.trim() || null,
        Online: mForm.Online.trim() ? normalizePortalUrl(mForm.Online) : null,
        Notes: mForm.Notes.trim() || null
      };
    }
    return {
      City: pForm.City.trim(),
      County: pForm.County.trim().toUpperCase(),
      zip: formatZipCode(pForm.zip.trim()),
      State: (pForm.State.trim() || 'FL').toUpperCase(),
      Terrain: (pForm.Terrain.trim() || 'B').toUpperCase(),
      PAlink: pForm.PAlink.trim() ? normalizePortalUrl(pForm.PAlink) : null,
      PermitByCounty: pForm.PermitByCounty.trim()
        ? normalizePortalUrl(pForm.PermitByCounty)
        : null,
      PermitByCity: pForm.PermitByCity.trim() ? normalizePortalUrl(pForm.PermitByCity) : null
    };
  }, [entityType, mForm, pForm]);

  const liveDiffs = useMemo(() => {
    return computeRecordDiffs(entityType, baselineRecord, normalizedProposed);
  }, [entityType, baselineRecord, normalizedProposed]);

  // Check if the targeted field already has a pending submission in MongoDB
  const targetFieldPendingWarning = useMemo(() => {
    if (existingPendingForRecord.length === 0) return null;
    if (activeTargetField) {
      const targetKey = mapMissingFieldToRecordKey(activeTargetField);
      const matching = existingPendingForRecord.find((req) =>
        req.diffs?.some((d) => d.field === targetKey)
      );
      if (matching) {
        return isSpanish
          ? `Ya existe una actualización pendiente para este campo enviada el ${matching.submittedAt}.`
          : `A pending submission already exists for this field (submitted ${matching.submittedAt}).`;
      }
    }
    return isSpanish
      ? `Este registro tiene ${existingPendingForRecord.length} cambio(s) pendiente(s) de revisión por un administrador.`
      : `This record already has ${existingPendingForRecord.length} pending submission(s) awaiting admin review.`;
  }, [existingPendingForRecord, activeTargetField, isSpanish]);

  if (!isOpen) return null;

  const isTargetHighlighted = (field: MissingMortgageField) => activeTargetField === field;

  const handleSwitchToAddNew = (type: PendingEntityType) => {
    setEntityType(type);
    setActionMode('create');
    setActiveTargetField(undefined);
    setExistingPendingForRecord([]);
    setSubmitError(null);
    if (type === 'mortgage') {
      setMForm({
        Name: '',
        Name2: 'ISAOA / ATIMA',
        Address: '',
        City: '',
        State: 'FL',
        ZIP: '',
        Telephone: '',
        Telephone2: '',
        FAX: '',
        email: '',
        Online: '',
        Notes: ''
      });
    } else {
      setPForm({
        City: '',
        County: '',
        zip: '',
        State: 'FL',
        Terrain: 'B',
        PAlink: '',
        PermitByCounty: '',
        PermitByCity: ''
      });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (entityType === 'mortgage' && !normalizedProposed.Name) {
      setSubmitError(
        isSpanish
          ? 'Por favor ingrese el nombre oficial del prestamista.'
          : 'Please enter the official Lender / Mortgagee Name.'
      );
      return;
    }

    if (entityType === 'permit' && (!normalizedProposed.City || !normalizedProposed.zip)) {
      setSubmitError(
        isSpanish
          ? 'Por favor ingrese la Ciudad y el Código Postal (ZIP).'
          : 'Please enter both City and 5-digit ZIP Code.'
      );
      return;
    }

    if (liveDiffs.length === 0) {
      setSubmitError(
        isSpanish
          ? 'No se detectaron cambios. Modifique o agregue al menos un campo antes de enviar.'
          : 'No changes detected. Please enter or modify at least one field before submitting.'
      );
      return;
    }

    const safetyCheck = validateProposedRecordSafety(normalizedProposed, submitterName, sourceReference);
    if (!safetyCheck.isClean) {
      setSubmitError(
        safetyCheck.error ||
          (isSpanish
            ? 'Por favor elimine términos inapropiados o texto de prueba no válido.'
            : 'Please remove inappropriate terms or test spam before submitting.')
      );
      return;
    }

    if (!turnstileToken) {
      setSubmitError(
        isSpanish
          ? 'Por favor complete la verificación de seguridad Cloudflare Turnstile.'
          : 'Please complete the Cloudflare Turnstile security verification before submitting.'
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const entityName =
        entityType === 'mortgage'
          ? String(normalizedProposed.Name || initialEntityName || 'Mortgage Lender')
          : getPermitDisplayName(normalizedProposed as any);

      const res = await submitPendingChange({
        entityType,
        action: actionMode,
        recordId: actionMode === 'update' ? resolvedRecordId : undefined,
        entityName,
        targetField: activeTargetField,
        currentRecord: baselineRecord,
        proposedChanges: normalizedProposed,
        submitterName: submitterName.trim() || undefined,
        sourceReference: sourceReference.trim() || undefined,
        turnstileToken
      });

      if (!res.ok || !res.request) {
        setSubmitError(
          res.error ||
            (isSpanish
              ? 'No se pudo guardar la solicitud de cambio.'
              : 'Unable to submit change request.')
        );
        return;
      }

      setSubmittedRequest(res.request);
      if (onSubmitted) {
        onSubmitted(res.request);
      }
      onToast(
        isSpanish ? 'Cambio Enviado para Revisión' : 'Submitted for Admin Review',
        isSpanish
          ? 'Un administrador revisará los cambios en 24–48 horas.'
          : 'Thank you! An administrator will review your changes in 24–48 hours.',
        'success'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto font-sans">
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-[calc(100vw-1.5rem)] sm:max-w-2xl shadow-2xl overflow-hidden my-auto flex flex-col max-h-[90vh]">
        {/* Modal Header */}
        <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-sky-500/20 border border-sky-400/30 flex items-center justify-center text-sky-300 shrink-0">
              {actionMode === 'update' ? (
                <Edit3 className="w-4 h-4" />
              ) : (
                <PlusCircle className="w-4 h-4" />
              )}
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold tracking-tight truncate">
                {actionMode === 'update'
                  ? isSpanish
                    ? 'Actualizar o Completar Información'
                    : 'Update or Add Missing Information'
                  : isSpanish
                  ? 'Añadir Nuevo Registro al Directorio'
                  : 'Add New Directory Record'}
              </h3>
              <p className="text-[11px] text-slate-300 truncate">
                {isSpanish
                  ? 'Actualización rápida para agentes de seguros y prestamistas'
                  : 'Fast 1-step directory contribution for lenders & insurance agents'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-slate-800 cursor-pointer transition-colors"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Dedicated 24-48 Hour Confirmation Screen */}
        {submittedRequest ? (
          <div className="p-6 sm:p-8 flex flex-col items-center text-center gap-4 overflow-y-auto">
            <div className="w-14 h-14 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center shadow-xs">
              <CheckCircle2 className="w-8 h-8" />
            </div>

            <div className="max-w-md space-y-1.5">
              <h4 className="text-lg font-bold text-slate-900">
                {isSpanish
                  ? '¡Gracias por ayudar a mantener actualizado FL InsureBase!'
                  : 'Thank You for Helping Keep FL InsureBase Accurate!'}
              </h4>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                {isSpanish
                  ? 'Sus cambios han sido guardados en la cola de verificación. Un administrador revisará y aplicará las actualizaciones en un plazo de 24 a 48 horas.'
                  : 'Your contribution has been saved to our verification queue. An administrator will review and apply your changes within 24–48 hours.'}
              </p>
            </div>

            {/* Summary of Submitted Field Changes */}
            <div className="w-full max-w-lg bg-slate-50 border border-slate-200/90 rounded-xl p-3.5 text-left">
              <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-slate-200/80">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="px-2 py-0.5 rounded-md bg-sky-100 text-sky-800 text-[10.5px] font-bold uppercase">
                    {submittedRequest.entityType === 'mortgage' ? 'Mortgagee' : 'FL Permit'}
                  </span>
                  <span className="text-xs font-bold text-slate-900 truncate">
                    {submittedRequest.entityName}
                  </span>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md shrink-0">
                  <Clock className="w-3 h-3" />
                  <span>{isSpanish ? 'Pendiente (24–48h)' : 'Pending Review (24–48h)'}</span>
                </span>
              </div>

              <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                {submittedRequest.diffs.map((diff) => (
                  <div
                    key={diff.field}
                    className="text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-1 bg-white border border-slate-200/70 rounded-lg px-2.5 py-1.5"
                  >
                    <span className="font-semibold text-slate-700">{diff.label}</span>
                    <div className="flex items-center gap-1.5 min-w-0 font-mono text-[11px]">
                      {diff.currentValue ? (
                        <>
                          <span className="text-slate-400 line-through truncate max-w-[140px]">
                            {diff.currentValue}
                          </span>
                          <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                        </>
                      ) : (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-sans text-[10px] font-bold">
                          + New
                        </span>
                      )}
                      <span className="text-emerald-700 font-bold truncate max-w-[200px]">
                        {diff.proposedValue}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="pt-2 flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer shadow-xs transition-colors"
              >
                {isSpanish ? 'Volver al Directorio' : 'Done & Return to Directory'}
              </button>
            </div>
          </div>
        ) : (
          /* Wizard Form Body */
          <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
            <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
              {/* Top Mode Switcher Bar: Update Existing vs Add New */}
              <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200/80 rounded-xl p-2">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {(initialMortgageRecord || initialPermitRecord || initialRecordId) && (
                    <button
                      type="button"
                      onClick={() => {
                        setActionMode('update');
                        setEntityType(initialPermitRecord ? 'permit' : 'mortgage');
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-all flex items-center gap-1.5 ${
                        actionMode === 'update'
                          ? 'bg-slate-900 text-white shadow-2xs'
                          : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200/80'
                      }`}
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>
                        {isSpanish ? 'Actualizar Registro Actual' : 'Update Selected Record'}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => handleSwitchToAddNew('mortgage')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-all flex items-center gap-1.5 ${
                      actionMode === 'create' && entityType === 'mortgage'
                        ? 'bg-sky-700 text-white shadow-2xs'
                        : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200/80'
                    }`}
                  >
                    <Building2 className="w-3.5 h-3.5" />
                    <span>{isSpanish ? '+ Nuevo Prestamista' : '+ Add New Lender'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSwitchToAddNew('permit')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-all flex items-center gap-1.5 ${
                      actionMode === 'create' && entityType === 'permit'
                        ? 'bg-sky-700 text-white shadow-2xs'
                        : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200/80'
                    }`}
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    <span>{isSpanish ? '+ Nueva Jurisdicción FL' : '+ Add FL Permit ZIP'}</span>
                  </button>
                </div>

                {resolvedRecordId && actionMode === 'update' && (
                  <span className="text-[11px] font-mono text-slate-500 bg-white border border-slate-200 px-2 py-0.5 rounded-md">
                    ID: {resolvedRecordId.slice(0, 12)}
                  </span>
                )}
              </div>

              {/* Existing Pending Submission Indicator */}
              {targetFieldPendingWarning && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200/90 flex items-start gap-2.5 text-xs text-amber-900">
                  <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <p className="font-bold">
                      {isSpanish
                        ? 'Actualización Pendiente Detectada'
                        : 'Existing Pending Submission On File'}
                    </p>
                    <p className="text-[11.5px] text-amber-800 mt-0.5">
                      {targetFieldPendingWarning}
                    </p>
                  </div>
                </div>
              )}

              {/* Focused Missing Field Fast Banner */}
              {activeTargetField && entityType === 'mortgage' && (
                <div className="p-3 rounded-xl bg-sky-50/90 border border-sky-200 flex items-center justify-between gap-2 text-xs text-sky-950">
                  <div className="flex items-center gap-2 min-w-0">
                    <Sparkles className="w-4 h-4 text-sky-600 shrink-0" />
                    <span>
                      {isSpanish ? 'Completando campo faltante para ' : 'Adding missing '}
                      <strong className="font-bold uppercase">{activeTargetField}</strong>
                      {mForm.Name ? ` — ${mForm.Name}` : ''}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTargetField(undefined)}
                    className="text-[11px] text-sky-700 hover:underline font-semibold cursor-pointer shrink-0"
                  >
                    {isSpanish ? 'Ver todos' : 'Clear highlight'}
                  </button>
                </div>
              )}

              {/* MORTGAGE RECORD FIELDS */}
              {entityType === 'mortgage' ? (
                <div className="space-y-3.5">
                  {/* Row 1: Lender Name & ISAOA / Clause Line */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        {isSpanish ? 'Nombre del Prestamista *' : 'Lender / Mortgagee Name *'}
                      </label>
                      <input
                        ref={nameInputRef}
                        type="text"
                        value={mForm.Name}
                        onChange={(e) => setMForm({ ...mForm, Name: e.target.value })}
                        onBlur={(e) => setMForm({ ...mForm, Name: e.target.value.trim() })}
                        placeholder="e.g. Wells Fargo Bank, N.A."
                        required
                        className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-semibold text-slate-900 focus:outline-hidden focus:border-sky-600 focus:ring-2 focus:ring-sky-500/20"
                      />
                    </div>

                    <div
                      className={`rounded-lg transition-all ${
                        isTargetHighlighted('clause')
                          ? 'p-2 -m-2 bg-amber-50/70 ring-2 ring-amber-400'
                          : ''
                      }`}
                    >
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        {isSpanish
                          ? 'Cláusula ISAOA / ATIMA o Línea 2'
                          : 'Clause Line 2 (ISAOA / ATIMA / Loss Payee)'}
                      </label>
                      <input
                        ref={clauseInputRef}
                        type="text"
                        value={mForm.Name2}
                        onChange={(e) => setMForm({ ...mForm, Name2: e.target.value })}
                        onBlur={(e) => setMForm({ ...mForm, Name2: e.target.value.trim() })}
                        placeholder="e.g. ISAOA / ATIMA"
                        className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-900 focus:outline-hidden focus:border-sky-600 focus:ring-2 focus:ring-sky-500/20"
                      />
                      {/* Quick-Select Clause Chips */}
                      <div className="flex items-center gap-1 flex-wrap mt-1.5">
                        {QUICK_CLAUSE_CHIPS.map((chip) => (
                          <button
                            key={chip}
                            type="button"
                            onClick={() => setMForm((prev) => ({ ...prev, Name2: chip }))}
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold cursor-pointer border transition-colors ${
                              mForm.Name2 === chip
                                ? 'bg-sky-700 text-white border-sky-700'
                                : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200'
                            }`}
                          >
                            {chip.length > 26 ? 'Full ISAOA/ATIMA Wording' : chip}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Row 2: Direct Contact Channels (Phone, FAX, Online Portal, Email) */}
                  <div className="bg-slate-50/90 border border-slate-200/90 rounded-xl p-3.5 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                        {isSpanish
                          ? 'Canales de Contacto y Portal de Seguros'
                          : 'Servicing Contact Channels & Insurance Portal'}
                      </span>
                      <span className="text-[10.5px] text-slate-400">
                        {isSpanish ? 'Formato automático activado' : 'Auto-formats on blur'}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {/* Phone */}
                      <div
                        className={`rounded-lg transition-all ${
                          isTargetHighlighted('phone')
                            ? 'p-2 -m-2 bg-amber-50/80 ring-2 ring-amber-400'
                            : ''
                        }`}
                      >
                        <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 mb-1">
                          <Phone className="w-3.5 h-3.5 text-sky-700" />
                          <span>{isSpanish ? 'Teléfono Principal' : 'Primary Phone'}</span>
                        </label>
                        <input
                          ref={phoneInputRef}
                          type="text"
                          value={mForm.Telephone}
                          onChange={(e) => setMForm({ ...mForm, Telephone: e.target.value })}
                          onBlur={(e) =>
                            setMForm({
                              ...mForm,
                              Telephone: normalizePhoneOrFax(e.target.value)
                            })
                          }
                          placeholder="e.g. (800) 555-0199"
                          className="w-full h-9 px-3 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900 focus:outline-hidden focus:border-sky-600 focus:ring-2 focus:ring-sky-500/20"
                        />
                      </div>

                      {/* FAX */}
                      <div
                        className={`rounded-lg transition-all ${
                          isTargetHighlighted('fax')
                            ? 'p-2 -m-2 bg-amber-50/80 ring-2 ring-amber-400'
                            : ''
                        }`}
                      >
                        <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 mb-1">
                          <Printer className="w-3.5 h-3.5 text-sky-700" />
                          <span>{isSpanish ? 'Número de FAX' : 'Insurance / Escrow FAX'}</span>
                        </label>
                        <input
                          ref={faxInputRef}
                          type="text"
                          value={mForm.FAX}
                          onChange={(e) => setMForm({ ...mForm, FAX: e.target.value })}
                          onBlur={(e) =>
                            setMForm({
                              ...mForm,
                              FAX: normalizePhoneOrFax(e.target.value)
                            })
                          }
                          placeholder="e.g. (800) 555-0192"
                          className="w-full h-9 px-3 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900 focus:outline-hidden focus:border-sky-600 focus:ring-2 focus:ring-sky-500/20"
                        />
                      </div>

                      {/* Online Portal */}
                      <div
                        className={`rounded-lg transition-all ${
                          isTargetHighlighted('portal')
                            ? 'p-2 -m-2 bg-amber-50/80 ring-2 ring-amber-400'
                            : ''
                        }`}
                      >
                        <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 mb-1">
                          <Globe className="w-3.5 h-3.5 text-sky-700" />
                          <span>{isSpanish ? 'Portal en Línea (URL)' : 'Online Insurance Portal URL'}</span>
                        </label>
                        <input
                          ref={portalInputRef}
                          type="text"
                          value={mForm.Online}
                          onChange={(e) => setMForm({ ...mForm, Online: e.target.value })}
                          onBlur={(e) =>
                            setMForm({
                              ...mForm,
                              Online: normalizePortalUrl(e.target.value)
                            })
                          }
                          placeholder="e.g. https://www.mycoverageinfo.com"
                          className="w-full h-9 px-3 rounded-lg bg-white border border-slate-300 text-xs text-slate-900 focus:outline-hidden focus:border-sky-600 focus:ring-2 focus:ring-sky-500/20"
                        />
                      </div>

                      {/* Email */}
                      <div
                        className={`rounded-lg transition-all ${
                          isTargetHighlighted('email')
                            ? 'p-2 -m-2 bg-amber-50/80 ring-2 ring-amber-400'
                            : ''
                        }`}
                      >
                        <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 mb-1">
                          <Mail className="w-3.5 h-3.5 text-sky-700" />
                          <span>{isSpanish ? 'Correo de Pólizas / Escrow' : 'Policy / Escrow Email'}</span>
                        </label>
                        <input
                          ref={emailInputRef}
                          type="email"
                          value={mForm.email}
                          onChange={(e) => setMForm({ ...mForm, email: e.target.value })}
                          onBlur={(e) =>
                            setMForm({ ...mForm, email: e.target.value.trim().toLowerCase() })
                          }
                          placeholder="e.g. insurance@lender.com"
                          className="w-full h-9 px-3 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900 focus:outline-hidden focus:border-sky-600 focus:ring-2 focus:ring-sky-500/20"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Row 3: Mailing Address (PO Box / Street, City, State, ZIP) */}
                  <div
                    className={`rounded-xl border border-slate-200/90 p-3.5 space-y-2.5 transition-all ${
                      isTargetHighlighted('address')
                        ? 'bg-amber-50/60 ring-2 ring-amber-400'
                        : 'bg-white'
                    }`}
                  >
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 block">
                      {isSpanish
                        ? 'Dirección Postal de Cláusula Hipotecaria'
                        : 'Mortgagee Clause Mailing Address'}
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                      <div className="sm:col-span-5">
                        <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                          {isSpanish ? 'Dirección / PO Box' : 'Street / PO Box'}
                        </label>
                        <input
                          ref={addressInputRef}
                          type="text"
                          value={mForm.Address}
                          onChange={(e) => setMForm({ ...mForm, Address: e.target.value })}
                          onBlur={(e) => setMForm({ ...mForm, Address: e.target.value.trim() })}
                          placeholder="PO Box 100515"
                          className="w-full h-8.5 px-2.5 rounded-lg border border-slate-300 text-xs text-slate-900 focus:outline-hidden focus:border-sky-600"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                          {isSpanish ? 'Ciudad' : 'City'}
                        </label>
                        <input
                          type="text"
                          value={mForm.City}
                          onChange={(e) => setMForm({ ...mForm, City: e.target.value })}
                          onBlur={(e) => setMForm({ ...mForm, City: e.target.value.trim() })}
                          placeholder="Florence"
                          className="w-full h-8.5 px-2.5 rounded-lg border border-slate-300 text-xs text-slate-900 focus:outline-hidden focus:border-sky-600"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                          {isSpanish ? 'Estado' : 'State'}
                        </label>
                        <input
                          type="text"
                          value={mForm.State}
                          onChange={(e) =>
                            setMForm({ ...mForm, State: e.target.value.toUpperCase() })
                          }
                          placeholder="SC"
                          maxLength={2}
                          className="w-full h-8.5 px-2.5 rounded-lg border border-slate-300 text-xs font-mono uppercase text-slate-900 focus:outline-hidden focus:border-sky-600"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                          ZIP
                        </label>
                        <input
                          type="text"
                          value={mForm.ZIP}
                          onChange={(e) => setMForm({ ...mForm, ZIP: e.target.value })}
                          onBlur={(e) => setMForm({ ...mForm, ZIP: e.target.value.trim() })}
                          placeholder="29502"
                          className="w-full h-8.5 px-2.5 rounded-lg border border-slate-300 text-xs font-mono text-slate-900 focus:outline-hidden focus:border-sky-600"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Row 4: Notes / Loan Servicing Instructions */}
                  <div>
                    <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 mb-1">
                      <FileText className="w-3.5 h-3.5 text-slate-500" />
                      <span>
                        {isSpanish
                          ? 'Notas de Servicio o Instrucciones Especiales (Opcional)'
                          : 'Servicing Notes or Special Instructions (Optional)'}
                      </span>
                    </label>
                    <input
                      type="text"
                      value={mForm.Notes}
                      onChange={(e) => setMForm({ ...mForm, Notes: e.target.value })}
                      onBlur={(e) => setMForm({ ...mForm, Notes: e.target.value.trim() })}
                      placeholder="e.g. Include loan number on all hazard dec pages; PIN required on portal"
                      className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-900 focus:outline-hidden focus:border-sky-600"
                    />
                  </div>
                </div>
              ) : (
                /* PERMIT RECORD FIELDS */
                <div className="space-y-3.5">
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        {isSpanish ? 'Ciudad / Municipio *' : 'City / Municipality *'}
                      </label>
                      <input
                        type="text"
                        value={pForm.City}
                        onChange={(e) => setPForm({ ...pForm, City: e.target.value })}
                        onBlur={(e) => setPForm({ ...pForm, City: e.target.value.trim() })}
                        placeholder="e.g. Miami"
                        required
                        className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-semibold text-slate-900 focus:outline-hidden focus:border-sky-600"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        {isSpanish ? 'Condado *' : 'County *'}
                      </label>
                      <input
                        type="text"
                        value={pForm.County}
                        onChange={(e) =>
                          setPForm({ ...pForm, County: e.target.value.toUpperCase() })
                        }
                        placeholder="e.g. MIAMI-DADE"
                        className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs uppercase text-slate-900 focus:outline-hidden focus:border-sky-600"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        ZIP Code *
                      </label>
                      <input
                        type="text"
                        value={pForm.zip}
                        onChange={(e) => setPForm({ ...pForm, zip: e.target.value })}
                        placeholder="33131"
                        maxLength={10}
                        required
                        className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900 focus:outline-hidden focus:border-sky-600"
                      />
                    </div>
                  </div>

                  <div className="bg-slate-50 border border-slate-200/90 rounded-xl p-3.5 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">
                          Property Appraiser URL
                        </label>
                        <input
                          type="text"
                          value={pForm.PAlink}
                          onChange={(e) => setPForm({ ...pForm, PAlink: e.target.value })}
                          onBlur={(e) =>
                            setPForm({ ...pForm, PAlink: normalizePortalUrl(e.target.value) })
                          }
                          placeholder="https://www.miamidade.gov/pa/"
                          className="w-full h-9 px-3 rounded-lg bg-white border border-slate-300 text-xs text-slate-900 focus:outline-hidden focus:border-sky-600"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">
                          City Building Permits Portal URL
                        </label>
                        <input
                          type="text"
                          value={pForm.PermitByCity}
                          onChange={(e) => setPForm({ ...pForm, PermitByCity: e.target.value })}
                          onBlur={(e) =>
                            setPForm({
                              ...pForm,
                              PermitByCity: normalizePortalUrl(e.target.value)
                            })
                          }
                          placeholder="https://www.miamigov.com/permits"
                          className="w-full h-9 px-3 rounded-lg bg-white border border-slate-300 text-xs text-slate-900 focus:outline-hidden focus:border-sky-600"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">
                          County Building Permits Portal URL
                        </label>
                        <input
                          type="text"
                          value={pForm.PermitByCounty}
                          onChange={(e) => setPForm({ ...pForm, PermitByCounty: e.target.value })}
                          onBlur={(e) =>
                            setPForm({
                              ...pForm,
                              PermitByCounty: normalizePortalUrl(e.target.value)
                            })
                          }
                          placeholder="https://www.miamidade.gov/permits"
                          className="w-full h-9 px-3 rounded-lg bg-white border border-slate-300 text-xs text-slate-900 focus:outline-hidden focus:border-sky-600"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">
                          Wind Terrain Exposure
                        </label>
                        <select
                          value={pForm.Terrain}
                          onChange={(e) => setPForm({ ...pForm, Terrain: e.target.value })}
                          className="w-full h-9 px-3 rounded-lg bg-white border border-slate-300 text-xs font-semibold text-slate-900 focus:outline-hidden focus:border-sky-600"
                        >
                          <option value="B">Terrain B (Standard Inland / Suburban)</option>
                          <option value="C">Terrain C (Coastal / Open Exposure)</option>
                          <option value="HVHZ">HVHZ (High-Velocity Hurricane Zone)</option>
                        </select>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Optional Verification Source / Submitter Note */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    {isSpanish
                      ? 'Fuente de Verificación (Opcional)'
                      : 'Verification Source (Optional)'}
                  </label>
                  <input
                    type="text"
                    value={sourceReference}
                    onChange={(e) => setSourceReference(e.target.value)}
                    placeholder={
                      isSpanish
                        ? 'ej. Carta de escrow, portal del prestamista'
                        : 'e.g. Lender escrow letter, dec request notice'
                    }
                    className="w-full h-8.5 px-2.5 rounded-lg border border-slate-200 text-xs text-slate-800 focus:outline-hidden focus:border-sky-600"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    {isSpanish
                      ? 'Su Nombre o Agencia (Opcional)'
                      : 'Your Name / Agency (Optional)'}
                  </label>
                  <input
                    type="text"
                    value={submitterName}
                    onChange={(e) => setSubmitterName(e.target.value)}
                    placeholder={isSpanish ? 'ej. Agencia de Seguros FL' : 'e.g. Florida Agency / Lender Rep'}
                    className="w-full h-8.5 px-2.5 rounded-lg border border-slate-200 text-xs text-slate-800 focus:outline-hidden focus:border-sky-600"
                  />
                </div>
              </div>

              {/* Live Diff Preview Strip */}
              <div className="rounded-xl bg-slate-50 border border-slate-200/90 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                {liveDiffs.length > 0 ? (
                  <div className="flex items-center gap-2 text-emerald-800 font-semibold flex-wrap">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>
                      {liveDiffs.length}{' '}
                      {liveDiffs.length === 1
                        ? isSpanish
                          ? 'campo listo para enviar:'
                          : 'field change ready to submit:'
                        : isSpanish
                        ? 'campos listos para enviar:'
                        : 'field changes ready to submit:'}
                    </span>
                    <div className="flex items-center gap-1 flex-wrap">
                      {liveDiffs.map((d) => (
                        <span
                          key={d.field}
                          className="px-2 py-0.5 rounded-md bg-emerald-100/80 text-emerald-900 border border-emerald-200 text-[11px] font-bold"
                        >
                          {d.isMissingContribution ? `+ ${d.label}` : d.label}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 text-slate-500">
                    <AlertCircle className="w-4 h-4 text-slate-400 shrink-0" />
                    <span>
                      {isSpanish
                        ? 'Agregue o modifique al menos un campo para activar el envío.'
                        : 'Enter or update at least one field above to enable submission.'}
                    </span>
                  </div>
                )}
              </div>

              {/* Verification Widget Container */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex flex-col items-center justify-center min-h-[75px] gap-2">
                <div ref={turnstileContainerRef} id="turnstile-container" />
                {turnstileError && (
                  <div className="flex items-center gap-2 text-xs text-rose-700">
                    <span>{turnstileError}</span>
                    <button
                      type="button"
                      onClick={() => setTurnstileRetryCount((c) => c + 1)}
                      className="px-2 py-0.5 rounded bg-white border border-rose-200 hover:bg-rose-50 font-semibold cursor-pointer"
                    >
                      {isSpanish ? 'Reintentar' : 'Retry'}
                    </button>
                  </div>
                )}
              </div>

              {submitError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2 font-medium">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{submitError}</span>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
              <span className="text-[11px] text-slate-500">
                {isCheckingPending
                  ? isSpanish
                    ? 'Verificando estado...'
                    : 'Checking status...'
                  : isSpanish
                  ? 'Los cambios se aplican tras aprobación del administrador (24–48h).'
                  : 'Changes are reviewed by an admin within 24–48 hours before updating live records.'}
              </span>

              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer transition-colors"
                >
                  {isSpanish ? 'Cancelar' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting || liveDiffs.length === 0 || !turnstileToken}
                  className="px-4 py-2 rounded-xl bg-sky-700 hover:bg-sky-800 disabled:bg-slate-300 disabled:text-slate-500 text-white text-xs font-bold cursor-pointer disabled:cursor-not-allowed shadow-xs transition-all flex items-center gap-1.5"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>
                    {isSubmitting
                      ? isSpanish
                        ? 'Enviando...'
                        : 'Submitting...'
                      : isSpanish
                      ? 'Enviar para Aprobación'
                      : 'Submit for Review'}
                  </span>
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

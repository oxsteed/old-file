#!/usr/bin/env python3
"""Group 15 slice 6c: insert referral-outcome keys (D-823..D-827) into the
five locale files as pure text insertion after unique anchor lines, so
all other bytes are preserved. Run from the repo root."""
import json
import sys

REFERRAL = {
    "en": {
        "performanceTitle": "Campaign performance",
        "performanceHelper": "Per campaign",
        "earnedNote": "Earned shows commission earned by the people you referred, not money owed to you.",
        "performanceEmpty": "No campaigns yet. Create a referral link to start tracking.",
        "outcomesButton": "Outcomes",
        "noOutcomes": "No signups through this link yet.",
        "pendingAge": "{days} days pending",
        "firstCommission": "First commission {amount}",
        "reverseButton": "Reverse",
        "reverseReasonPlaceholder": "Why is this attribution being reversed?",
        "correctionButton": "Request correction",
        "correctionReverse": "Reverse this attribution",
        "correctionReassign": "Move to another link",
        "correctionTargetPlaceholder": "Choose a link",
        "correctionReasonPlaceholder": "What needs correcting?",
        "correctionSubmit": "Send request",
    },
    "es": {
        "performanceTitle": "Rendimiento de la campaña",
        "performanceHelper": "Por campaña",
        "earnedNote": "Lo ganado muestra la comisión que ganaron las personas que recomendaste, no el dinero que se te debe.",
        "performanceEmpty": "Aún no hay campañas. Crea un enlace de referencia para empezar a seguir.",
        "outcomesButton": "Resultados",
        "noOutcomes": "Aún no hay registros con este enlace.",
        "pendingAge": "{days} días pendiente",
        "firstCommission": "Primera comisión {amount}",
        "reverseButton": "Revertir",
        "reverseReasonPlaceholder": "¿Por qué se revierte esta atribución?",
        "correctionButton": "Solicitar corrección",
        "correctionReverse": "Revertir esta atribución",
        "correctionReassign": "Mover a otro enlace",
        "correctionTargetPlaceholder": "Elige un enlace",
        "correctionReasonPlaceholder": "¿Qué hay que corregir?",
        "correctionSubmit": "Enviar solicitud",
    },
    "fr": {
        "performanceTitle": "Performance de la campagne",
        "performanceHelper": "Par campagne",
        "earnedNote": "Les gains correspondent aux commissions gagnées par les personnes que vous avez parrainées, pas à l'argent qui vous est dû.",
        "performanceEmpty": "Aucune campagne pour l'instant. Créez un lien de parrainage pour commencer le suivi.",
        "outcomesButton": "Résultats",
        "noOutcomes": "Aucune inscription via ce lien pour l'instant.",
        "pendingAge": "{days} jours en attente",
        "firstCommission": "Première commission {amount}",
        "reverseButton": "Annuler",
        "reverseReasonPlaceholder": "Pourquoi cette attribution est-elle annulée ?",
        "correctionButton": "Demander une correction",
        "correctionReverse": "Annuler cette attribution",
        "correctionReassign": "Déplacer vers un autre lien",
        "correctionTargetPlaceholder": "Choisir un lien",
        "correctionReasonPlaceholder": "Que faut-il corriger ?",
        "correctionSubmit": "Envoyer la demande",
    },
    "ht": {
        "performanceTitle": "Pèfòmans kanpay la",
        "performanceHelper": "Pa kanpay",
        "earnedNote": "Lajan ou genyen an montre komisyon moun ou te refere yo te fè, pa lajan yo dwe ou.",
        "performanceEmpty": "Pa gen kanpay pou kounye a. Kreye yon lyen referans pou kòmanse swiv.",
        "outcomesButton": "Rezilta",
        "noOutcomes": "Pa gen enskripsyon nan lyen sa a pou kounye a.",
        "pendingAge": "{days} jou an atant",
        "firstCommission": "Premye komisyon {amount}",
        "reverseButton": "Anile",
        "reverseReasonPlaceholder": "Poukisa atribisyon sa a ap anile?",
        "correctionButton": "Mande koreksyon",
        "correctionReverse": "Anile atribisyon sa a",
        "correctionReassign": "Deplase nan yon lòt lyen",
        "correctionTargetPlaceholder": "Chwazi yon lyen",
        "correctionReasonPlaceholder": "Kisa pou korije?",
        "correctionSubmit": "Voye demann lan",
    },
    "ar": {
        "performanceTitle": "أداء الحملة",
        "performanceHelper": "لكل حملة",
        "earnedNote": "تُظهر الأرباح العمولة التي حققها الأشخاص الذين أحلتهم، وليس المال المستحق لك.",
        "performanceEmpty": "لا توجد حملات بعد. أنشئ رابط إحالة لبدء التتبع.",
        "outcomesButton": "النتائج",
        "noOutcomes": "لا توجد تسجيلات عبر هذا الرابط بعد.",
        "pendingAge": "معلّقة منذ {days} أيام",
        "firstCommission": "العمولة الأولى {amount}",
        "reverseButton": "إلغاء",
        "reverseReasonPlaceholder": "لماذا يتم إلغاء هذا الإسناد؟",
        "correctionButton": "طلب تصحيح",
        "correctionReverse": "إلغاء هذا الإسناد",
        "correctionReassign": "نقل إلى رابط آخر",
        "correctionTargetPlaceholder": "اختر رابطًا",
        "correctionReasonPlaceholder": "ما الذي يحتاج إلى تصحيح؟",
        "correctionSubmit": "إرسال الطلب",
    },
}

TABLE = {
    "en": {"campaign": "Campaign", "signups": "Signups", "pending": "Pending", "confirmed": "Confirmed", "reversed": "Reversed", "earned": "Earned by referrals", "total": "Total"},
    "es": {"campaign": "Campaña", "signups": "Registros", "pending": "Pendientes", "confirmed": "Confirmados", "reversed": "Revertidos", "earned": "Ganado por referidos", "total": "Total"},
    "fr": {"campaign": "Campagne", "signups": "Inscriptions", "pending": "En attente", "confirmed": "Confirmés", "reversed": "Annulés", "earned": "Gagné par les parrainages", "total": "Total"},
    "ht": {"campaign": "Kanpay", "signups": "Enskripsyon", "pending": "An atant", "confirmed": "Konfime", "reversed": "Anile", "earned": "Moun ou refere yo te genyen", "total": "Total"},
    "ar": {"campaign": "الحملة", "signups": "التسجيلات", "pending": "معلّقة", "confirmed": "مؤكدة", "reversed": "ملغاة", "earned": "أرباح الإحالات", "total": "الإجمالي"},
}

STATUS = {
    "en": {"pending": "Pending", "confirmed": "Confirmed", "reversed": "Reversed"},
    "es": {"pending": "Pendiente", "confirmed": "Confirmado", "reversed": "Revertido"},
    "fr": {"pending": "En attente", "confirmed": "Confirmé", "reversed": "Annulé"},
    "ht": {"pending": "An atant", "confirmed": "Konfime", "reversed": "Anile"},
    "ar": {"pending": "معلّقة", "confirmed": "مؤكدة", "reversed": "ملغاة"},
}

TOASTS = {
    "en": {"attributionReversed": "Attribution reversed", "correctionRequested": "Correction requested"},
    "es": {"attributionReversed": "Atribución revertida", "correctionRequested": "Corrección solicitada"},
    "fr": {"attributionReversed": "Attribution annulée", "correctionRequested": "Correction demandée"},
    "ht": {"attributionReversed": "Atribisyon an anile", "correctionRequested": "Koreksyon mande"},
    "ar": {"attributionReversed": "تم إلغاء الإسناد", "correctionRequested": "تم طلب التصحيح"},
}

ERRORS = {
    "en": {
        "reverseAttribution": "Could not reverse the attribution.",
        "requestCorrection": "Could not send the correction request.",
        "correctionOpen": "A correction request is already open for this attribution.",
    },
    "es": {
        "reverseAttribution": "No se pudo revertir la atribución.",
        "requestCorrection": "No se pudo enviar la solicitud de corrección.",
        "correctionOpen": "Ya hay una solicitud de corrección abierta para esta atribución.",
    },
    "fr": {
        "reverseAttribution": "Impossible d'annuler l'attribution.",
        "requestCorrection": "Impossible d'envoyer la demande de correction.",
        "correctionOpen": "Une demande de correction est déjà ouverte pour cette attribution.",
    },
    "ht": {
        "reverseAttribution": "Li pa t posib pou anile atribisyon an.",
        "requestCorrection": "Li pa t posib pou voye demann koreksyon an.",
        "correctionOpen": "Gen yon demann koreksyon ki deja louvri pou atribisyon sa a.",
    },
    "ar": {
        "reverseAttribution": "تعذّر إلغاء الإسناد.",
        "requestCorrection": "تعذّر إرسال طلب التصحيح.",
        "correctionOpen": "يوجد طلب تصحيح مفتوح بالفعل لهذا الإسناد.",
    },
}


def insert_after(lines, anchor_substr, new_lines):
    hits = [i for i, line in enumerate(lines) if anchor_substr in line]
    assert len(hits) == 1, f"anchor {anchor_substr!r}: {len(hits)} hits"
    idx = hits[0]
    # The anchor line has no trailing comma when it is the last key; add one.
    if not lines[idx].rstrip().endswith(","):
        lines[idx] = lines[idx].rstrip("\n") + ",\n"
    lines[idx + 1:idx + 1] = new_lines
    return lines


def main():
    for lang in ("en", "es", "fr", "ht", "ar"):
        path = f"client/src/locales/{lang}.json"
        with open(path, encoding="utf-8") as fh:
            lines = fh.readlines()

        ref = REFERRAL[lang]
        table = TABLE[lang]
        status = STATUS[lang]
        # Indent inside the referral object is 6 spaces; nested objects 8.
        block = []
        for key in (
            "performanceTitle", "performanceHelper", "earnedNote",
            "performanceEmpty", "outcomesButton", "noOutcomes",
            "pendingAge", "firstCommission", "reverseButton",
            "reverseReasonPlaceholder", "correctionButton",
            "correctionReverse", "correctionReassign",
            "correctionTargetPlaceholder", "correctionReasonPlaceholder",
            "correctionSubmit",
        ):
            block.append(f'      "{key}": {json.dumps(ref[key], ensure_ascii=False)},\n')
        block.append('      "table": {\n')
        for i, key in enumerate(("campaign", "signups", "pending", "confirmed", "reversed", "earned", "total")):
            comma = "," if i < 6 else ""
            block.append(f'        "{key}": {json.dumps(table[key], ensure_ascii=False)}{comma}\n')
        block.append('      },\n')
        block.append('      "status": {\n')
        for i, key in enumerate(("pending", "confirmed", "reversed")):
            comma = "," if i < 2 else ""
            block.append(f'        "{key}": {json.dumps(status[key], ensure_ascii=False)}{comma}\n')
        block.append('      }\n')
        insert_after(lines, '"previewRate"', block)

        toasts = TOASTS[lang]
        toast_block = [
            f'      "{k}": {json.dumps(v, ensure_ascii=False)},\n' for k, v in toasts.items()
        ]
        # Last toast line must not end with a comma.
        toast_block[-1] = toast_block[-1].rstrip(",\n") + "\n"
        insert_after(lines, '"linkRenamed"', toast_block)

        errors = ERRORS[lang]
        err_block = [
            f'      "{k}": {json.dumps(v, ensure_ascii=False)},\n' for k, v in errors.items()
        ]
        err_block[-1] = err_block[-1].rstrip(",\n") + "\n"
        insert_after(lines, '"linkLabelTaken"', err_block)

        with open(path, "w", encoding="utf-8") as fh:
            fh.writelines(lines)
        # Validate the file still parses.
        with open(path, encoding="utf-8") as fh:
            json.load(fh)
        print(f"{lang}: inserted")


if __name__ == "__main__":
    main()

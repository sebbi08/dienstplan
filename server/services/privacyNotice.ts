import { eq } from 'drizzle-orm'
import {
  checkPrivacyNoticeLabel, checkPrivacyNoticeUrl, PrivacyNoticeError, privacyNoticeOf, type PrivacyNotice, type PrivacyNoticeInput,
} from '../../shared/domain/privacyNotice'
import type { PrivacyTemplateFacts } from '../../shared/domain/privacyTemplates'
import type { Db } from '../db/client'
import { facilities } from '../db/schema'
import { ServiceError } from '../lib/errors'
import { getChildRetentionYears, readSetting, writeSetting } from './appSettings'
import { getRetentionSettings } from './retentionSettings'

/** The app_settings keys: one link for all facilities (the Träger's). */
const URL_KEY = 'privacy_notice_url'
const LABEL_KEY = 'privacy_notice_label'

/** The link to the Träger's privacy notice as the pages show it (shared/domain/privacyNotice.ts); no address = no link. */
export function getPrivacyNotice(db: Db): PrivacyNotice {
  return privacyNoticeOf(readSetting(db, URL_KEY), readSetting(db, LABEL_KEY))
}

/**
 * Stores the link (the Träger): an https address or nothing (400 privacy_notice_url_invalid otherwise) and the link text
 * (400 privacy_notice_label_invalid when too long). An empty address removes the link everywhere.
 */
export function setPrivacyNotice(db: Db, input: PrivacyNoticeInput): PrivacyNotice {
  let url: string | null
  let label: string
  try {
    url = checkPrivacyNoticeUrl(input.url)
    label = checkPrivacyNoticeLabel(input.label)
  }
  catch (error) {
    if (error instanceof PrivacyNoticeError) throw new ServiceError(400, error.code)
    throw error
  }
  db.transaction((tx) => {
    writeSetting(tx, URL_KEY, url ?? '')
    writeSetting(tx, LABEL_KEY, label)
  })
  return getPrivacyNotice(db)
}

/**
 * What the print templates (Art. 13) and the VVT draft fill in for the facility: its name, the Löschfrist of the child
 * records, the facility's periods and the Träger's link. Read fresh for every printout – nothing is stored.
 */
export function privacyTemplateFacts(db: Db, facilityId: number): PrivacyTemplateFacts {
  const name = db.select({ name: facilities.name }).from(facilities).where(eq(facilities.id, facilityId)).get()?.name
  if (name === undefined) throw new ServiceError(404, 'facility_not_found')
  return {
    facilityName: name,
    childRetentionYears: getChildRetentionYears(db),
    retention: getRetentionSettings(db, facilityId),
    noticeUrl: getPrivacyNotice(db).url,
  }
}

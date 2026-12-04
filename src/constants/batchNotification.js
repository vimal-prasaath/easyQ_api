/** Patients per departure wave for a doctor slot */
export const BATCH_SIZE = 5;

/** Minutes before slot start added on top of driving ETA for "leave now" */
export const BATCH_BUFFER_MINUTES = 5;

/** Minutes after suggestedArrivalAt before no-show and next batch release */
export const BATCH_NO_SHOW_MINUTES = 10;

export const BATCH_DEPARTURE_NOTIFICATION_TYPE = 'batch_departure_notification';

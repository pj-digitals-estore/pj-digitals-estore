// What a delivery partner may keep seeing about a customer once a job is over.
// Active jobs show everything (the driver needs it); finished jobs keep name and area for a while (disputes,
// "where did I go") and then lose the phone number, street, landmark and exact pin.

const FINISHED = ["delivered", "failed", "rejected", "cancelled"];
export const detailHours = () => Math.max(0, Number(process.env.DRIVER_HISTORY_DETAIL_HOURS ?? 48));

export const maskFinishedJob = <T extends { status?: string; updatedAt?: Date | string; drop?: any }>(job: T, nowMs = Date.now(), hours = detailHours()): T => {
  if (!job || !FINISHED.includes(String(job.status))) return job;
  const at = job.updatedAt ? new Date(job.updatedAt).getTime() : 0;
  if (at && nowMs - at < hours * 3600e3) return job;
  const d = job.drop || {};
  return { ...job, drop: { fullName: d.fullName, city: d.city, state: d.state, location: d.location }, customerDetailsRemoved: true };
};

-- Existing pending previews can never gain permissions to change experiment data.
ALTER TABLE agent_suggestions ADD COLUMN action TEXT NOT NULL DEFAULT 'schedule.update'
  CHECK (action IN ('schedule.update','demand.status','experiment.groups'));

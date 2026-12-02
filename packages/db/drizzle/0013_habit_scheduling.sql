ALTER TABLE "habit" ADD COLUMN "days" integer[] DEFAULT '{1,2,3,4,5,6,7}'::integer[] NOT NULL;--> statement-breakpoint
ALTER TABLE "habit" ADD COLUMN "time" time;--> statement-breakpoint
ALTER TABLE "habit" ADD COLUMN "duration_minutes" integer;--> statement-breakpoint
ALTER TABLE "habit_checkin" ADD COLUMN "time" time;
ALTER TABLE `match_predictions` ADD `whiteGoals` double;--> statement-breakpoint
ALTER TABLE `match_predictions` ADD `greenGoals` double;--> statement-breakpoint
ALTER TABLE `match_predictions` ADD `model` int DEFAULT 1 NOT NULL;
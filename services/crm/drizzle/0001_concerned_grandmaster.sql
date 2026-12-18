CREATE INDEX "crm_coupon_promotion_idx" ON "crm_coupon" USING btree ("promotion_id");--> statement-breakpoint
CREATE INDEX "crm_customer_org_created_idx" ON "crm_customer" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "crm_favorite_session_idx" ON "crm_favorite" USING btree ("organization_id","session_id","created_at");
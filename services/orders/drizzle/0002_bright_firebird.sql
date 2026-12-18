CREATE INDEX "ord_cart_status_created_idx" ON "ord_cart" USING btree ("organization_id","branch_id","status","created_at");--> statement-breakpoint
CREATE INDEX "ord_ticket_branch_created_idx" ON "ord_kitchen_ticket" USING btree ("organization_id","branch_id","created_at");--> statement-breakpoint
CREATE INDEX "ord_order_session_idx" ON "ord_order" USING btree ("organization_id","session_id","created_at");--> statement-breakpoint
CREATE INDEX "ord_order_branch_created_idx" ON "ord_order" USING btree ("organization_id","branch_id","created_at");--> statement-breakpoint
CREATE INDEX "ord_payment_provider_order_idx" ON "ord_payment" USING btree ("provider","provider_order_id");--> statement-breakpoint
CREATE INDEX "ord_payment_org_created_idx" ON "ord_payment" USING btree ("organization_id","created_at");
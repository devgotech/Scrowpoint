package notify

import (
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"

	"core-backend/internal/db"
	"core-backend/internal/emails"
	"core-backend/internal/services"
)

var moneyRow = regexp.MustCompile(`^(−?)₦([0-9,]+(?:\.[0-9]{2})?)$`)

func TestReceiptLinesAddUpAndSellerSeesDelivery(t *testing.T) {
	booked := time.Date(2026, 12, 17, 8, 0, 0, 0, time.UTC)
	const courierRow = "Courier (booked by Scrowpoint)"
	cases := []struct {
		name                   string
		change                 func(o *db.Order)
		buyerRow               string // the delivery row's label, "" for none
		sellerHas, sellerLacks []string
	}{
		{"no delivery fee", func(*db.Order) {}, "", []string{"₦685,000"}, []string{"Delivery fee", "for delivery"}},
		{"seller's own fee", func(o *db.Order) {
			o.DeliveryFee, o.DeliveryFeeMode = 4500, db.DeliveryFeeAtCheckout
		}, "Delivery", []string{"Item price", "₦685,000", "Delivery fee", "₦4,500", "Total released", "₦689,500"}, []string{"courier Scrowpoint booked"}},
		{"courier booked", func(o *db.Order) {
			o.DeliveryFee, o.DeliveryFeeMode = 1513.5, db.DeliveryFeeCourier
			o.Courier = &db.CourierShipment{BookedAt: &booked}
		}, courierRow, []string{"₦685,000", "₦1,513.50 for delivery", "isn't part of your payout"}, []string{"Delivery fee", "₦686,513.50"}},
		// The booking failed and the seller sent it: the fee is the seller's.
		{"courier never booked", func(o *db.Order) {
			o.DeliveryFee, o.DeliveryFeeMode = 4500, db.DeliveryFeeCourier
			o.Courier = &db.CourierShipment{}
		}, "Delivery", []string{"Delivery fee", "₦689,500"}, []string{"courier Scrowpoint booked"}},
		{"with discount and credit", func(o *db.Order) {
			o.DeliveryFee, o.DeliveryFeeMode = 4500, db.DeliveryFeeAtCheckout
			o.FeeBeforeDiscount, o.FeeDiscount, o.FeeDiscountKind, o.FeeCreditUsed = 10275, 3000, services.DiscountReferral, 2000
			o.PlatformFee = 5275
		}, "Delivery", []string{"₦689,500"}, nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			order := testOrder(db.EscrowStateCompleted)
			tc.change(order)
			order.TotalAmount = order.ItemPrice + order.DeliveryFee + order.PlatformFee + order.GatewayFee

			_, content := receipt("Ada", order, orderView(order, order.TotalAmount)).Build(emails.Links{})
			var sum, total float64
			deliveryRow := ""
			for _, row := range content.Details {
				m := moneyRow.FindStringSubmatch(row.Value)
				if m == nil {
					continue
				}
				v, err := strconv.ParseFloat(strings.ReplaceAll(m[2], ",", ""), 64)
				if err != nil {
					t.Fatal(err)
				}
				if m[1] != "" {
					v = -v
				}
				if row.Label == "Total paid" {
					total = v
					continue
				}
				if row.Label == "Delivery" || row.Label == courierRow {
					deliveryRow = row.Label
				}
				sum += v
			}
			if total == 0 || sum != total {
				t.Errorf("lines add up to %v, total paid is %v: %+v", sum, total, content.Details)
			}
			if deliveryRow != tc.buyerRow {
				t.Errorf("delivery row = %q, want %q", deliveryRow, tc.buyerRow)
			}

			_, seller := fundsReleased("Tunde", order, orderView(order, order.SellerAmount())).Build(emails.Links{})
			text := strings.Join(seller.Paragraphs, "\n")
			for _, row := range seller.Details {
				text += "\n" + row.Label + ": " + row.Value
			}
			for _, want := range tc.sellerHas {
				if !strings.Contains(text, want) {
					t.Errorf("seller email lacks %q:\n%s", want, text)
				}
			}
			for _, not := range tc.sellerLacks {
				if strings.Contains(text, not) {
					t.Errorf("seller email shouldn't say %q:\n%s", not, text)
				}
			}
		})
	}
}

// The service request pick-lists (Oct 20, 2026).
// The AI must choose from these, so tickets match the lists exactly when they're entered.
import { BRAND } from "./brand.js";

export const ISSUES = [
  "Air Conditioner", "Air Conditioner Leak", "Air Filter", "Alarm", "Ants", "Bathtub Damage", "Bathtub Leak",
  "Bed Bugs", "Bees", "Birds", "Break In", "Carbon Monoxide Sensor", "Carpet", "Ceiling Damage", "Ceiling Leak",
  "Closet Rod/Shelving", "Cockroaches", "Countertop", "Dishwasher", "Door", "Doorbell/Buzzer", "Drain/Pipe Clog",
  "Driveway", "Dryer", "Electrical Breaker", "Electrical Outlet", "Elevator", "Fan", "Faucet Leak", "Fence/Gate",
  "Fire", "Fireplace", "Flooding", "Foul Odor", "Freezer", "Fridge", "Furniture", "Garage Door",
  "Garage Door Keys - Locked Out", "Garbage Disposal", "Gas Leak", "Gas Smell", "General Leak", "Hard Floors",
  "Heater", "Internet", "Key Access - Locked Out", "Landscaping", "Landscaping - Trees", "Lighting", "Loose Animal",
  "Mailbox", "Mailbox Locked Out", "Microwave", "Mold/Mildew", "Mole/Gopher", "No Electricity", "No Water",
  "Noise Complaint", "Not Maintenance Related", "Other Maintenance - Not Listed", "Outdoor Deck/Patio", "Oven",
  "Paint", "Parking Issues", "Pavement", "Pipe Leak", "Pool", "Rain Gutters", "Rats/Mice", "Roof Leak Exterior",
  "Roof Shingles/Tiles", "Screen - Window/Door", "Sewer", "Shower Glass", "Shower Head", "Shower Leak",
  "Shower Tile/Surface Damage", "Sink Damage", "Sink Leaking", "Smoke Detector", "Snow Service", "Spiders",
  "Sprinklers", "Stove", "Sump Pump", "Termites", "Thermostat", "Toilet Clog", "Toilet Is Running Continuously",
  "Toilet Paper Holder", "Toilet Seat/Lid", "Towel Rack", "Trash Can/Dumpster", "Wall Damage", "Wall Leaking",
  "Washer", "Wasps", "Water Cloudy or Discolored", "Water Faucet Outside", "Water Heater", "Water Hose Outside",
  "Water Pressure", "Window", "Window Blind/Coverings"
];

export const TRADES = [
  "Alarm/Security", "Appliances", "Capital Improvements", "Carpet Cleaning", "Carpet/Flooring", "Cleaning",
  "Deck Repair", "Doors/Windows", "Drywall Repair", "Electrical", "Elevator Services", "Fences/Gates",
  "Fire/Water Damage", "Fireplace/Chimney", "Garage Doors", "General Contractor", "Gutter Cleaning", "HVAC",
  "Handyperson", "Inspections", "Keys/Locks", "Landscaping", "Other", "Painting", "Parking Lots/Driveways",
  "Pest Control", "Plumbing", "Pool/Spa", "Preventative Maintenance", "Redevelopment",
  "Repairs and Maintenance: Exterior", "Repairs and Maintenance: Interior", "Roofing", "Septic System",
  "Smoke/Carbon Monoxide Detectors", "Snow Removal", "Trash/Recycling", "Turnover", "Utilities"
];

// Who a new ticket goes to unless the reporter says it needs a vendor.
export const DEFAULT_ASSIGNEE = { assignee: "Office", get vendor() { return BRAND.name; } };

// Each issue's vendor trade. The AI picks the issue; the trade follows from it, so the pair is always consistent.
export const ISSUE_TRADE = {
  "Air Conditioner": "HVAC", "Air Conditioner Leak": "HVAC", "Air Filter": "HVAC", "Alarm": "Alarm/Security",
  "Ants": "Pest Control", "Bathtub Damage": "Plumbing", "Bathtub Leak": "Plumbing", "Bed Bugs": "Pest Control",
  "Bees": "Pest Control", "Birds": "Pest Control", "Break In": "Alarm/Security",
  "Carbon Monoxide Sensor": "Smoke/Carbon Monoxide Detectors", "Carpet": "Carpet/Flooring",
  "Ceiling Damage": "Drywall Repair", "Ceiling Leak": "Plumbing", "Closet Rod/Shelving": "Handyperson",
  "Cockroaches": "Pest Control", "Countertop": "Repairs and Maintenance: Interior", "Dishwasher": "Appliances",
  "Door": "Doors/Windows", "Doorbell/Buzzer": "Electrical", "Drain/Pipe Clog": "Plumbing",
  "Driveway": "Parking Lots/Driveways", "Dryer": "Appliances", "Electrical Breaker": "Electrical",
  "Electrical Outlet": "Electrical", "Elevator": "Elevator Services", "Fan": "Electrical", "Faucet Leak": "Plumbing",
  "Fence/Gate": "Fences/Gates", "Fire": "Fire/Water Damage", "Fireplace": "Fireplace/Chimney",
  "Flooding": "Fire/Water Damage", "Foul Odor": "Plumbing", "Freezer": "Appliances", "Fridge": "Appliances",
  "Furniture": "Handyperson", "Garage Door": "Garage Doors", "Garage Door Keys - Locked Out": "Keys/Locks",
  "Garbage Disposal": "Appliances", "Gas Leak": "Utilities", "Gas Smell": "Utilities", "General Leak": "Plumbing",
  "Hard Floors": "Carpet/Flooring", "Heater": "HVAC", "Internet": "Utilities", "Key Access - Locked Out": "Keys/Locks",
  "Landscaping": "Landscaping", "Landscaping - Trees": "Landscaping", "Lighting": "Electrical",
  "Loose Animal": "Pest Control", "Mailbox": "Repairs and Maintenance: Exterior", "Mailbox Locked Out": "Keys/Locks",
  "Microwave": "Appliances", "Mold/Mildew": "Fire/Water Damage", "Mole/Gopher": "Pest Control",
  "No Electricity": "Electrical", "No Water": "Plumbing", "Noise Complaint": "Other", "Not Maintenance Related": "Other",
  "Other Maintenance - Not Listed": "Other", "Outdoor Deck/Patio": "Deck Repair", "Oven": "Appliances",
  "Paint": "Painting", "Parking Issues": "Parking Lots/Driveways", "Pavement": "Parking Lots/Driveways",
  "Pipe Leak": "Plumbing", "Pool": "Pool/Spa", "Rain Gutters": "Gutter Cleaning", "Rats/Mice": "Pest Control",
  "Roof Leak Exterior": "Roofing", "Roof Shingles/Tiles": "Roofing", "Screen - Window/Door": "Doors/Windows",
  "Sewer": "Plumbing", "Shower Glass": "Plumbing", "Shower Head": "Plumbing", "Shower Leak": "Plumbing",
  "Shower Tile/Surface Damage": "Repairs and Maintenance: Interior", "Sink Damage": "Plumbing",
  "Sink Leaking": "Plumbing", "Smoke Detector": "Smoke/Carbon Monoxide Detectors", "Snow Service": "Snow Removal",
  "Spiders": "Pest Control", "Sprinklers": "Landscaping", "Stove": "Appliances", "Sump Pump": "Plumbing",
  "Termites": "Pest Control", "Thermostat": "HVAC", "Toilet Clog": "Plumbing",
  "Toilet Is Running Continuously": "Plumbing", "Toilet Paper Holder": "Handyperson", "Toilet Seat/Lid": "Plumbing",
  "Towel Rack": "Handyperson", "Trash Can/Dumpster": "Trash/Recycling", "Wall Damage": "Drywall Repair",
  "Wall Leaking": "Plumbing", "Washer": "Appliances", "Wasps": "Pest Control",
  "Water Cloudy or Discolored": "Plumbing", "Water Faucet Outside": "Plumbing", "Water Heater": "Plumbing",
  "Water Hose Outside": "Plumbing", "Water Pressure": "Plumbing", "Window": "Doors/Windows",
  "Window Blind/Coverings": "Handyperson"
};

// Words people use, mapped to the issue names. Used when the AI's answer isn't an exact match.
// Checked in order; the first issue whose words all appear wins.
export const ISSUE_KEYWORDS = [
  [["smoke", "detector"], "Smoke Detector"], [["smoke", "alarm"], "Smoke Detector"], [["carbon", "monoxide"], "Carbon Monoxide Sensor"],
  [["co", "detector"], "Carbon Monoxide Sensor"], [["gas", "leak"], "Gas Leak"], [["gas", "smell"], "Gas Smell"], [["smell", "gas"], "Gas Smell"],
  [["burner"], "Stove"], [["stove"], "Stove"], [["range"], "Stove"], [["cooktop"], "Stove"], [["oven"], "Oven"], [["microwave"], "Microwave"],
  [["dishwasher"], "Dishwasher"], [["disposal"], "Garbage Disposal"], [["freezer"], "Freezer"], [["ice", "maker"], "Fridge"],
  [["fridge"], "Fridge"], [["refrigerator"], "Fridge"], [["washer"], "Washer"], [["washing", "machine"], "Washer"], [["dryer"], "Dryer"],
  [["water", "heater"], "Water Heater"], [["hot", "water"], "Water Heater"], [["toilet", "running"], "Toilet Is Running Continuously"],
  [["toilet", "clog"], "Toilet Clog"], [["toilet", "seat"], "Toilet Seat/Lid"], [["sink", "leak"], "Sink Leaking"], [["faucet"], "Faucet Leak"],
  [["shower", "head"], "Shower Head"], [["shower", "leak"], "Shower Leak"], [["tub", "leak"], "Bathtub Leak"], [["clog"], "Drain/Pipe Clog"],
  [["drain"], "Drain/Pipe Clog"], [["pipe", "leak"], "Pipe Leak"], [["ceiling", "leak"], "Ceiling Leak"], [["roof", "leak"], "Roof Leak Exterior"],
  [["leak"], "General Leak"], [["flood"], "Flooding"], [["sump"], "Sump Pump"], [["sewer"], "Sewer"], [["no", "water"], "No Water"],
  [["water", "pressure"], "Water Pressure"], [["no", "heat"], "Heater"], [["furnace"], "Heater"], [["heat"], "Heater"], [["boiler"], "Heater"],
  [["thermostat"], "Thermostat"], [["ac"], "Air Conditioner"], [["air", "conditioner"], "Air Conditioner"], [["filter"], "Air Filter"],
  [["breaker"], "Electrical Breaker"], [["outlet"], "Electrical Outlet"], [["no", "power"], "No Electricity"], [["no", "electricity"], "No Electricity"],
  [["light"], "Lighting"], [["fixture"], "Lighting"], [["fan"], "Fan"], [["doorbell"], "Doorbell/Buzzer"], [["buzzer"], "Doorbell/Buzzer"],
  [["locked", "out"], "Key Access - Locked Out"], [["lock"], "Door"], [["key"], "Key Access - Locked Out"], [["garage", "door"], "Garage Door"],
  [["screen"], "Screen - Window/Door"], [["window", "blind"], "Window Blind/Coverings"], [["blind"], "Window Blind/Coverings"], [["window"], "Window"],
  [["door"], "Door"], [["mice"], "Rats/Mice"], [["mouse"], "Rats/Mice"], [["rat"], "Rats/Mice"], [["roach"], "Cockroaches"], [["ants"], "Ants"],
  [["bed", "bugs"], "Bed Bugs"], [["wasp"], "Wasps"], [["bees"], "Bees"], [["termite"], "Termites"], [["mold"], "Mold/Mildew"],
  [["gutter"], "Rain Gutters"], [["shingle"], "Roof Shingles/Tiles"], [["drywall"], "Wall Damage"], [["wall"], "Wall Damage"],
  [["ceiling"], "Ceiling Damage"], [["paint"], "Paint"], [["carpet"], "Carpet"], [["floor"], "Hard Floors"], [["vinyl"], "Hard Floors"],
  [["countertop"], "Countertop"], [["railing"], "Outdoor Deck/Patio"], [["handrail"], "Outdoor Deck/Patio"], [["stoop"], "Outdoor Deck/Patio"],
  [["deck"], "Outdoor Deck/Patio"], [["fence"], "Fence/Gate"], [["gate"], "Fence/Gate"], [["snow"], "Snow Service"], [["tree"], "Landscaping - Trees"],
  [["grass"], "Landscaping"], [["trash"], "Trash Can/Dumpster"], [["dumpster"], "Trash Can/Dumpster"], [["mailbox"], "Mailbox"],
  [["downspout"], "Rain Gutters"], [["elevator"], "Elevator"], [["fireplace"], "Fireplace"], [["internet"], "Internet"], [["odor"], "Foul Odor"]
];

import React from 'react';
import { CalendarRemindersWorkspace } from './CalendarRemindersWorkspace';
import { InsuranceWorkspace } from './InsuranceWorkspace';
import { LoansLendingWorkspace } from './LoansLendingWorkspace';
import { NetWorthWorkspace } from './NetWorthWorkspace';
import { IncomePayslipsWorkspace } from './IncomePayslipsWorkspace';
import { VehiclesWorkspace } from './VehiclesWorkspace';
import { HealthWorkspace } from './HealthWorkspace';
import { TravelWorkspace } from './TravelWorkspace';
import { PeopleOccasionsWorkspace } from './PeopleOccasionsWorkspace';
import { RelocationWorkspace } from './RelocationWorkspace';

export const InsuranceModule: React.FC = () => <InsuranceWorkspace />;

export const LoansLendingModule: React.FC = () => <LoansLendingWorkspace />;

export const NetWorthModule: React.FC = () => <NetWorthWorkspace />;

export const IncomePayslipsModule: React.FC = () => <IncomePayslipsWorkspace />;

export const VehiclesModule: React.FC = () => <VehiclesWorkspace />;

export const HealthModule: React.FC = () => <HealthWorkspace />;

export const CalendarRemindersModule: React.FC = () => <CalendarRemindersWorkspace />;

export const TravelModule: React.FC = () => <TravelWorkspace />;

export const PeopleOccasionsModule: React.FC = () => <PeopleOccasionsWorkspace />;

export const RelocationModule: React.FC = () => <RelocationWorkspace />;

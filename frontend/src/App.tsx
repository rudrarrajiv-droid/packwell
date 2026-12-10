import React from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Dashboard from './pages/Dashboard';
import JobCards from './pages/JobCards';
import MasterData from './pages/MasterData';
import Inventory from './pages/Inventory';
import Settings from './pages/Settings';
import Login from './pages/Login';
import FinishGoods from './pages/FinishGoods';
import FreightCharge from './pages/FreightCharge';
import PurchaseOrders from './pages/PurchaseOrders';
import Salary from './pages/Salary';
import DC from './pages/DC';
import MR from './pages/MR';
import RM from './pages/RM';
import Scrap from './pages/Scrap';
import PlantDailyMIS from './pages/PlantDailyMIS';
import Planning from './pages/Planning';
import JobCosting from './pages/JobCosting';
import ConversionCost from './pages/ConversionCost';
import AppLayout from './layouts/AppLayout';
import { AuthProvider } from './contexts/AuthContext';
import ProtectedRoute from './components/ProtectedRoute';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      staleTime: 1000 * 60 * 10, // 10 minutes cache
      gcTime: 1000 * 60 * 60,    // Retain inactive query cache in memory for 60 minutes
    },
  },
});

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <Router>
          <Routes>
            <Route path="/login" element={<Login />} />
            
            <Route path="/" element={<ProtectedRoute />}>
              <Route element={<AppLayout />}>
                <Route index element={<Navigate to="/purchase-orders" replace />} />
                <Route path="dashboard" element={<Dashboard />} />
                <Route path="plant-daily-mis" element={<PlantDailyMIS />} />
                <Route path="planning" element={<Planning />} />
                <Route path="planning/corrugation" element={<Planning defaultTab="corrugation" />} />
                <Route path="planning/dispatch" element={<Planning defaultTab="dispatch" />} />
                <Route path="job-costing" element={<JobCosting />} />
                <Route path="conversion-cost" element={<ConversionCost />} />
                <Route path="job-cards" element={<JobCards />} />
                <Route path="purchase-orders" element={<PurchaseOrders />} />
                <Route path="master-data" element={<MasterData />} />
                <Route path="inventory" element={<Inventory />} />
                <Route path="production" element={<Navigate to="/job-costing" replace />} />
                <Route path="finish-goods" element={<FinishGoods />} />
                <Route path="freight" element={<FreightCharge />} />
                <Route path="salary" element={<Salary />} />
                <Route path="dc" element={<DC />} />
                <Route path="profit-and-loss" element={<MR />} />
                <Route path="raw-material" element={<RM />} />
                <Route path="scrap" element={<Scrap />} />
                <Route path="settings" element={<Settings />} />
                
                {/* Fallbacks for old routes */}
                <Route path="mr" element={<Navigate to="/profit-and-loss" replace />} />
                <Route path="rm" element={<Navigate to="/raw-material" replace />} />
                <Route path="*" element={<Navigate to="/purchase-orders" replace />} />
              </Route>
            </Route>
          </Routes>
        </Router>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;

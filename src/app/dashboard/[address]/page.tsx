import React from 'react';
import DashboardComponentWrapper from '@/components/DashboardComponentWrapper';
import Layout from '@/components/Layout';

const DashboardPageWithAddress = async () => {
  return (
    <Layout page='dashboard'>
      <DashboardComponentWrapper/>
    </Layout>
  )
}

export default DashboardPageWithAddress

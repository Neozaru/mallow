import React from 'react';
import Layout from '@/components/Layout';
import ExploreComponent from '@/components/ExploreComponent';

const Explore = async () => {
  return (
    <Layout page={'explore'}>
      <ExploreComponent />
    </Layout>
  );
};

export default Explore;
